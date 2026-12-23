import { describe, expect, it } from 'vitest'
import {
  computeInkArea,
  computeInkMoments,
  computeProjectionGaps,
  flattenContour,
} from '@/lib/qualityCheck/polygonGeometry'
import {
  buildRobustStat,
  computeRadarFromSamples,
  evaluateSampleAgainstRadar,
  RADAR_SUSPECT_SCORE,
  radarZScore,
  type RadarReferenceData,
} from '@/lib/qualityCheck/qualityRadar'
import { analyzeFontPopulation } from '@/lib/qualityCheck/populationAnalysisAdapter'
import type { GlyphGeometrySample } from '@/lib/qualityCheck/glyphSampling'
import type { FontData, GlyphData, PathData } from '@/domain'
import { normalizeGlyphToLayers } from '@/domain'

const squarePolygon = (
  xMin: number,
  yMin: number,
  xMax: number,
  yMax: number
) => [
  { x: xMin, y: yMin },
  { x: xMax, y: yMin },
  { x: xMax, y: yMax },
  { x: xMin, y: yMax },
]

describe('computeInkMoments', () => {
  it('computes centroid and spread of a square', () => {
    const moments = computeInkMoments([squarePolygon(0, 0, 100, 100)])!
    expect(moments.area).toBeCloseTo(10000)
    expect(moments.centroidX).toBeCloseTo(50)
    expect(moments.centroidY).toBeCloseTo(50)
    // 均勻分布的標準差 = 邊長 / sqrt(12)
    expect(moments.spreadX).toBeCloseTo(100 / Math.sqrt(12), 1)
  })

  it('subtracts holes but keeps the centroid of a symmetric donut', () => {
    const moments = computeInkMoments([
      squarePolygon(0, 0, 100, 100),
      squarePolygon(40, 40, 60, 60),
    ])!
    expect(moments.area).toBeCloseTo(10000 - 400)
    expect(moments.centroidX).toBeCloseTo(50)
    expect(moments.centroidY).toBeCloseTo(50)
  })

  it('is independent of contour orientation', () => {
    const clockwise = [...squarePolygon(0, 0, 100, 100)].reverse()
    const moments = computeInkMoments([clockwise])!
    expect(moments.area).toBeCloseTo(10000)
    expect(moments.centroidX).toBeCloseTo(50)
  })

  it('does not misclassify a partially overlapping stroke as a counter', () => {
    // L 形筆畫：底橫 (0,0)-(300,100) + 右豎 (200,0)-(300,300)，面積 50000
    const lShape = [
      { x: 0, y: 0 },
      { x: 300, y: 0 },
      { x: 300, y: 300 },
      { x: 200, y: 300 },
      { x: 200, y: 100 },
      { x: 0, y: 100 },
    ]
    // 交疊筆畫：第一個頂點 (250,150) 落在 L 的墨水內，但多數頂點在外
    const crossingStroke = [
      { x: 250, y: 150 },
      { x: 250, y: 250 },
      { x: 150, y: 250 },
      { x: 150, y: 150 },
    ]
    // 單點判定會把整條筆畫當挖空（50000 − 10000）；多數決應視為實心
    expect(computeInkArea([lShape, crossingStroke])).toBeGreaterThan(50000)
    const moments = computeInkMoments([lShape, crossingStroke])!
    expect(moments.centroidX).toBeGreaterThan(0)
    expect(moments.centroidX).toBeLessThan(300)
    expect(moments.spreadY).toBeGreaterThan(0)
  })
})

describe('stroke width estimate', () => {
  it('recovers the width of a bar and of a closed ring', () => {
    const bar = computeInkMoments([squarePolygon(0, 0, 600, 80)])!
    const ring = computeInkMoments([
      squarePolygon(0, 0, 600, 600),
      squarePolygon(80, 80, 520, 520),
    ])!
    expect(bar.strokeWidth).toBeCloseTo(80)
    expect(ring.strokeWidth).toBeCloseTo(80)
  })

  it('does not depend on how many separate strokes there are', () => {
    const bars = computeInkMoments([
      squarePolygon(0, 0, 600, 80),
      squarePolygon(0, 200, 600, 280),
      squarePolygon(0, 400, 600, 480),
    ])!
    expect(bars.strokeWidth).toBeCloseTo(80)
  })
})

describe('messy outlines', () => {
  it('counts a contour pasted twice once', () => {
    const bar = squarePolygon(0, 0, 600, 80)
    expect(computeInkArea([bar, bar.map((point) => ({ ...point }))])).toBe(
      48000
    )
  })

  it('keeps a part solid when it pokes slightly past its counter', () => {
    const frame = [
      squarePolygon(0, 0, 1000, 1000),
      squarePolygon(100, 100, 900, 900),
    ]
    const part = [
      { x: 300, y: 300 },
      { x: 500, y: 90 },
      { x: 700, y: 300 },
      { x: 700, y: 700 },
      { x: 300, y: 700 },
    ]
    expect(computeInkArea([...frame, part])).toBe(360000 + 202000)
  })
})

describe('buildRobustStat / radarZScore', () => {
  it('computes median and robust scale', () => {
    const stat = buildRobustStat([10, 12, 11, 9, 10, 50])!
    expect(stat.median).toBeCloseTo(10.5)
    expect(radarZScore(50, stat)).toBeGreaterThan(3)
    expect(Math.abs(radarZScore(10, stat))).toBeLessThan(1)
  })

  it('falls back to IQR when MAD degenerates', () => {
    // 過半樣本同值 → MAD = 0，但仍有離散度
    const stat = buildRobustStat([10, 10, 10, 10, 10, 14, 6, 18, 2])!
    expect(stat.scale).toBeGreaterThan(0)
  })

  it('uses one-sided scales for skewed distributions', () => {
    // 下側緊密、上側長尾（3type 報告：邊距眾數貼近範圍最大值端）
    const stat = buildRobustStat([8, 9, 9, 10, 10, 10, 12, 15, 20, 30, 50])!
    expect(stat.scaleBelow).toBeLessThan(stat.scaleAbove)
    // 同樣距離的偏離：往緊密側是大事，往長尾側是常態
    expect(Math.abs(radarZScore(6, stat))).toBeGreaterThan(3)
    expect(radarZScore(14, stat)).toBeLessThan(2)
  })

  it('takes a long tail as ordinary, but not a batch of wrong glyphs', () => {
    const statWithTailAt = (tail: number) =>
      buildRobustStat(
        Array.from({ length: 100 }, (_, index) =>
          index < 85 ? 40 + (index % 11) : tail
        )
      )!
    expect(radarZScore(60, statWithTailAt(60))).toBeLessThan(2)
    expect(radarZScore(90, statWithTailAt(90))).toBeGreaterThan(3)
  })
})

const makeSquarePath = (
  xMin: number,
  yMin: number,
  xMax: number,
  yMax: number
): PathData => ({
  id: 'p1',
  closed: true,
  nodes: [
    { id: 'n1', x: xMin, y: yMin, kind: 'oncurve', segmentType: 'line' },
    { id: 'n2', x: xMax, y: yMin, kind: 'oncurve', segmentType: 'line' },
    { id: 'n3', x: xMax, y: yMax, kind: 'oncurve', segmentType: 'line' },
    { id: 'n4', x: xMin, y: yMax, kind: 'oncurve', segmentType: 'line' },
  ],
})

const makeHanGlyph = (index: number, path: PathData): GlyphData =>
  normalizeGlyphToLayers({
    id: `g${index}`,
    name: `g${index}`,
    unicodes: [(0x4e00 + index).toString(16).toUpperCase()],
    paths: [path],
    components: [],
    componentRefs: [],
    metrics: { width: 1000, lsb: 0, rsb: 0 },
  }) as unknown as GlyphData

const makeFontData = (glyphs: GlyphData[]): FontData =>
  ({
    glyphs: Object.fromEntries(glyphs.map((glyph) => [glyph.id, glyph])),
    unitsPerEm: 1000,
    lineMetricsHorizontalLayout: {
      ascender: { value: 880 },
      descender: { value: -120 },
    },
  }) as unknown as FontData

describe('buildRadarAnalysis', () => {
  it('ranks the deviant glyph first with reasons', () => {
    const glyphs: GlyphData[] = []
    // 24 個正常字：邊距與重心都帶小幅、不對稱的抖動
    for (let index = 0; index < 24; index += 1) {
      const jitter = (index % 5) * 2.5
      const skew = (index % 3) * 4
      glyphs.push(
        makeHanGlyph(
          index,
          makeSquarePath(
            55 + jitter,
            -55 - jitter,
            938 - skew,
            815 + jitter - skew
          )
        )
      )
    }
    // 離群字：整體大幅偏右
    glyphs.push(makeHanGlyph(24, makeSquarePath(320, -55, 990, 815)))

    const radar = analyzeFontPopulation(makeFontData(glyphs)).radar!
    expect(radar.sampleCount).toBe(25)
    expect(radar.suspects.length).toBeGreaterThan(0)
    expect(radar.suspects[0]!.glyphId).toBe('g24')
    expect(radar.suspects[0]!.reasons.length).toBeGreaterThan(0)
    // 重心偏移應該是其中一個異常原因
    expect(
      radar.suspects[0]!.reasons.some(
        (reason) => reason.dimension === 'balance'
      )
    ).toBe(true)
    // 維度分數因離群字而低於滿分
    const balanceScore = radar.dimensionScores.find(
      (entry) => entry.dimension === 'balance'
    )!
    expect(balanceScore.score).toBeLessThan(100)
  })

  it('does not flag a simple glyph whose smaller face follows the complexity trend', () => {
    const glyphs: GlyphData[] = []
    // 22 個複雜字：大字面、大墨量（實心方塊 → 複雜度與字面尺寸完全線性相關）
    for (let index = 0; index < 22; index += 1) {
      const jitter = (index % 5) * 6
      const size = 850 + jitter
      glyphs.push(
        makeHanGlyph(
          index,
          makeSquarePath(
            (1000 - size) / 2,
            -120 + (880 + 120 - size) / 2,
            (1000 + size) / 2,
            -120 + (880 + 120 + size) / 2
          )
        )
      )
    }
    // 3 個簡單字：依延伸性原則做小，落在複雜度→尺寸趨勢線上
    for (let index = 22; index < 25; index += 1) {
      const size = 550
      glyphs.push(
        makeHanGlyph(
          index,
          makeSquarePath(
            (1000 - size) / 2,
            -120 + (880 + 120 - size) / 2,
            (1000 + size) / 2,
            -120 + (880 + 120 + size) / 2
          )
        )
      )
    }

    const radar = analyzeFontPopulation(makeFontData(glyphs)).radar!
    const simpleGlyph = radar.evaluationByGlyphId.get('g22')!
    // 修正前：widthRatio/heightRatio 直接比一致性，簡單小字必被誤報。
    // 字數少到只有單一視窗時，由 peer-mismatch 折扣接手壓住誤報
    expect(
      simpleGlyph.reasons.some((reason) => reason.dimension === 'proportion')
    ).toBe(false)
    expect(radar.suspects.some((suspect) => suspect.glyphId === 'g22')).toBe(
      false
    )
  })

  it('leaves side forms such as 艹 out of the comparison', () => {
    const glyphs = Array.from({ length: 25 }, (_, index) =>
      makeHanGlyph(index, makeSquarePath(60 + (index % 5), -60, 940, 820))
    )
    glyphs.push(
      normalizeGlyphToLayers({
        ...makeHanGlyph(25, makeSquarePath(60, 600, 940, 820)),
        id: 'grass',
        unicodes: ['8279'],
      })
    )
    const radar = analyzeFontPopulation(makeFontData(glyphs)).radar!
    expect(radar.sampleCount).toBe(25)
    expect(radar.evaluationByGlyphId.has('grass')).toBe(false)
  })

  it('returns null when there are not enough Han samples', () => {
    const glyphs = [makeHanGlyph(0, makeSquarePath(50, -50, 950, 820))]
    expect(analyzeFontPopulation(makeFontData(glyphs)).radar).toBeNull()
  })
})

const makeStratumSample = (
  id: string,
  faceWidth: number,
  inkArea: number,
  jitter: number,
  sideType: 'framing' | 'branching' = 'branching',
  centroidY = 380
): GlyphGeometrySample => {
  const advance = 1000
  const xMin = (advance - faceWidth) / 2 + jitter
  const xMax = xMin + faceWidth
  const yMin = 200
  const yMax = 560
  const faceArea = faceWidth * (yMax - yMin)
  const coverage = sideType === 'framing' ? 0.9 : 0.3
  return {
    glyphId: id,
    glyphName: id,
    character: id,
    advance,
    bounds: { xMin, yMin, xMax, yMax },
    sides: {
      left: { type: sideType, bearing: Math.round(xMin), coverage },
      right: {
        type: sideType,
        bearing: Math.round(advance - xMax),
        coverage,
      },
      top: {
        type: sideType,
        bearing: Math.round(880 - yMax),
        coverage,
      },
      bottom: {
        type: sideType,
        bearing: Math.round(yMin - -120),
        coverage,
      },
    },
    ink: {
      bounds: { xMin, yMin, xMax, yMax },
      inkArea,
      faceArea,
      inkToFaceRatio: Math.min(1, inkArea / faceArea),
      inkToEmRatio: inkArea / (advance * 1000),
      centroidX: (xMin + xMax) / 2,
      centroidY,
      spreadX: faceWidth / Math.sqrt(12),
      spreadY: 100,
      gapX: null,
      gapY: null,
      strokeWidth: 70,
    },
  }
}

describe('complexity strata', () => {
  it('compares glyphs against similar-complexity peers, not the whole font', () => {
    const samples: GlyphGeometrySample[] = []
    // 35 個簡單字（低墨量、小字面）+ 35 個複雜字（高墨量、大字面）
    for (let index = 0; index < 35; index += 1) {
      samples.push(
        makeStratumSample(`s${index}`, 500, 40000, ((index % 5) - 2) * 4)
      )
    }
    for (let index = 0; index < 35; index += 1) {
      samples.push(
        makeStratumSample(`c${index}`, 900, 640000, ((index % 5) - 2) * 4)
      )
    }
    // 錯誤的簡單字：墨量少（複雜度低）卻撐滿字面
    samples.push(makeStratumSample('wrong', 900, 40000, 0))

    const radar = computeRadarFromSamples(samples, {
      top: 880,
      bottom: -120,
      unitsPerEm: 1000,
    })!
    expect(radar.strata.windows.length).toBeGreaterThan(1)
    // 正常的簡單小字不再因為「跟全字體不同」被列為可疑
    expect(radar.suspects.some((suspect) => suspect.glyphId === 's0')).toBe(
      false
    )
    // 同層內的真離群仍被抓到
    expect(radar.suspects.some((suspect) => suspect.glyphId === 'wrong')).toBe(
      true
    )
  })

  it('does not let stroke-like ultra-simple glyphs dominate the suspects', () => {
    const samples: GlyphGeometrySample[] = []
    // 連續複雜度光譜：字面與墨量隨複雜度平滑成長
    for (let index = 0; index < 200; index += 1) {
      const faceWidth = 300 + index * 3
      samples.push(
        makeStratumSample(
          `g${index}`,
          faceWidth,
          0.5 * faceWidth * 360,
          ((index % 5) - 2) * 4
        )
      )
    }
    // 3 個丶/丨類極簡字：字面遠小於最低視窗的中位字，但延續同一條趨勢
    for (let index = 0; index < 3; index += 1) {
      samples.push(makeStratumSample(`dot${index}`, 120, 0.5 * 120 * 360, 0))
    }
    // 真離群：複雜度低卻撐滿字面
    samples.push(makeStratumSample('bloated', 900, 0.5 * 400 * 360, 0))

    const radar = computeRadarFromSamples(samples, {
      top: 880,
      bottom: -120,
      unitsPerEm: 1000,
    })!
    // 修正前：極簡字在最低 quantile 層內仍是極端值，霸佔風險榜前列
    expect(
      radar.suspects.some((suspect) => suspect.glyphId.startsWith('dot'))
    ).toBe(false)
    expect(
      radar.suspects.some((suspect) => suspect.glyphId === 'bloated')
    ).toBe(true)
  })

  it('compares enclosure glyphs against their own cohort, not open glyphs', () => {
    const samples: GlyphGeometrySample[] = []
    // 24 個口框/日目類全包圍字：依排版慣例字面收窄
    for (let index = 0; index < 24; index += 1) {
      samples.push(
        makeStratumSample(
          `box${index}`,
          560 + (index % 5) * 4,
          100000,
          0,
          'framing'
        )
      )
    }
    // 違反慣例的口框字：跟無包圍字一樣撐滿字面
    samples.push(makeStratumSample('wrongbox', 700, 100000, 0, 'framing'))
    // 20 個無包圍字：正常撐滿字面
    for (let index = 0; index < 20; index += 1) {
      samples.push(
        makeStratumSample(`open${index}`, 700 + (index % 5) * 4, 100000, 0)
      )
    }

    const radar = computeRadarFromSamples(samples, {
      top: 880,
      bottom: -120,
      unitsPerEm: 1000,
    })!
    // 修正前：包圍字跟全視窗比，整個家族因「字面偏窄、留白偏多」集體上榜
    const suspectIds = radar.suspects.map((suspect) => suspect.glyphId)
    expect(suspectIds.filter((id) => id.startsWith('box'))).toEqual([])
    expect(suspectIds.filter((id) => id.startsWith('open'))).toEqual([])
    // 同 cohort 內的真離群仍被抓到
    expect(suspectIds).toContain('wrongbox')
  })

  it('keeps semantic-enclosure glyphs in the framing cohort even when drawn broken', () => {
    const buildSamples = () => {
      const samples: GlyphGeometrySample[] = []
      for (let index = 0; index < 24; index += 1) {
        samples.push(
          makeStratumSample(
            `box${index}`,
            560 + (index % 5) * 4,
            100000,
            0,
            'framing'
          )
        )
      }
      for (let index = 0; index < 20; index += 1) {
        samples.push(
          makeStratumSample(`open${index}`, 700 + (index % 5) * 4, 100000, 0)
        )
      }
      // 畫壞的包圍字：撐滿字面且邊緣不成線 → 幾何分型誤判為無包圍，
      // 跟撐滿字面的 open 群比起來毫無異狀
      samples.push(makeStratumSample('broken', 700, 100000, 0, 'branching'))
      return samples
    }
    const bodyBox = { top: 880, bottom: -120, unitsPerEm: 1000 }

    // 沒有語意資料：幾何 cohort 跟著畫壞的輪廓跑，錯誤被遮蔽
    const blindRadar = computeRadarFromSamples(buildSamples(), bodyBox)!
    expect(
      blindRadar.suspects.some((suspect) => suspect.glyphId === 'broken')
    ).toBe(false)

    // GlyphWiki 判定它是包圍字：強制與包圍 cohort 比 → 字面過寬被抓到
    const radar = computeRadarFromSamples(
      buildSamples(),
      bodyBox,
      new Set(['broken'])
    )!
    expect(radar.enclosureCharacters.has('broken')).toBe(true)
    expect(radar.suspects.some((suspect) => suspect.glyphId === 'broken')).toBe(
      true
    )
  })

  it('flags an off-center framing glyph via the symmetry feature', () => {
    const samples: GlyphGeometrySample[] = []
    // 24 個左右皆框架的字：大致置中（lsb−rsb 在 ±6 內抖動）
    for (let index = 0; index < 24; index += 1) {
      samples.push(
        makeStratumSample(
          `box${index}`,
          560,
          100000,
          ((index % 5) - 2) * 3,
          'framing'
        )
      )
    }
    // 未置中的框架字：整體右移 40（lsb−rsb = 80）
    samples.push(makeStratumSample('offcenter', 560, 100000, 40, 'framing'))

    const radar = computeRadarFromSamples(samples, {
      top: 880,
      bottom: -120,
      unitsPerEm: 1000,
    })!
    const evaluation = radar.evaluationByGlyphId.get('offcenter')!
    expect(
      evaluation.reasons.some((reason) => reason.key === 'bearing:symmetryH')
    ).toBe(true)
    expect(
      radar.suspects.some((suspect) => suspect.glyphId === 'offcenter')
    ).toBe(true)
  })

  it('uses reference residuals to allow glyph-specific natural balance', () => {
    const bodyBox = { top: 880, bottom: -120, unitsPerEm: 1000 }
    const samples: GlyphGeometrySample[] = []
    // 這套字的整體重心風格偏低：同儕 median 約 -5% UPM。
    for (let index = 0; index < 24; index += 1) {
      samples.push(
        makeStratumSample(
          `peer${index}`,
          700,
          100000,
          ((index % 5) - 2) * 3,
          'branching',
          330 + ((index % 5) - 2)
        )
      )
    }
    // 「人」在參考字體中相對同儕又自然低 4% UPM，這裡落在 hybrid expected。
    samples.push(makeStratumSample('人', 700, 100000, 0, 'branching', 290))
    samples.push(
      makeStratumSample('excessively-low', 700, 100000, 0, 'branching', 250)
    )

    const blindRadar = computeRadarFromSamples(samples, bodyBox)!
    expect(
      blindRadar.evaluationByGlyphId
        .get('人')!
        .reasons.some((reason) => reason.key === 'balance:centroidY')
    ).toBe(true)

    const radar = computeRadarFromSamples(samples, bodyBox, undefined, {
      source: 'Synthetic Noto residuals',
      residualsByCharacter: {
        人: {
          'balance:centroidY': { value: -0.04, confidence: 1 },
        },
        'excessively-low': {
          'balance:centroidY': { value: -0.04, confidence: 1 },
        },
      },
    })!
    expect(
      radar.evaluationByGlyphId
        .get('人')!
        .reasons.some((reason) => reason.key === 'balance:centroidY')
    ).toBe(false)

    const lowReason = radar.evaluationByGlyphId
      .get('excessively-low')!
      .reasons.find((reason) => reason.key === 'balance:centroidY')
    expect(lowReason?.basis).toBe('reference')
    expect(lowReason?.median).toBeCloseTo(-0.09, 2)
    expect(lowReason?.zScore).toBeLessThan(-2)
  })
})

describe('projection gap detection', () => {
  it('measures the widest ink-free band inside the face', () => {
    const gaps = computeProjectionGaps(
      [squarePolygon(0, 0, 40, 100), squarePolygon(60, 0, 100, 100)],
      { xMin: 0, xMax: 100, yMin: 0, yMax: 100 }
    )
    expect(gaps.gapX).toBeGreaterThan(14)
    expect(gaps.gapX).toBeLessThan(26)
    expect(gaps.gapY).toBe(0)
  })

  it('flags drifted-apart components, unless reference says the gap is natural', () => {
    const bodyBox = { top: 880, bottom: -120, unitsPerEm: 1000 }
    const withGap = (
      sample: GlyphGeometrySample,
      gapRatio: number
    ): GlyphGeometrySample => ({
      ...sample,
      ink: { ...sample.ink, gapX: 700 * gapRatio },
    })
    const buildSamples = () => {
      const samples: GlyphGeometrySample[] = []
      for (let index = 0; index < 24; index += 1) {
        samples.push(
          withGap(
            makeStratumSample(`peer${index}`, 700, 100000, 0),
            0.05 + (index % 5) * 0.005
          )
        )
      }
      // 左右部件被拉開的字：外框、重心都正常，只有內部空帶變寬
      samples.push(withGap(makeStratumSample('drifted', 700, 100000, 0), 0.3))
      // 天生大間隙的字（如 州）
      samples.push(withGap(makeStratumSample('州', 700, 100000, 0), 0.3))
      return samples
    }

    const blindRadar = computeRadarFromSamples(buildSamples(), bodyBox)!
    const drifted = blindRadar.evaluationByGlyphId.get('drifted')!
    expect(drifted.reasons.some((reason) => reason.key === 'gap:x')).toBe(true)
    expect(
      blindRadar.suspects.some((suspect) => suspect.glyphId === 'drifted')
    ).toBe(true)

    const radar = computeRadarFromSamples(buildSamples(), bodyBox, undefined, {
      source: 'Synthetic residuals',
      residualsByCharacter: {
        州: { 'gap:x': { value: 0.25, confidence: 1 } },
      },
    })!
    expect(
      radar.evaluationByGlyphId
        .get('州')!
        .reasons.some((reason) => reason.key === 'gap:x')
    ).toBe(false)
    expect(
      radar.evaluationByGlyphId
        .get('drifted')!
        .reasons.some((reason) => reason.key === 'gap:x')
    ).toBe(true)
  })
})

describe('gaps when most glyphs have none', () => {
  const bodyBox = { top: 880, bottom: -120, unitsPerEm: 1000 }
  const withGap = (id: string, gapRatio: number): GlyphGeometrySample => {
    const sample = makeStratumSample(id, 700, 100000, 0)
    return { ...sample, ink: { ...sample.ink, gapX: 700 * gapRatio } }
  }
  const peers = Array.from({ length: 60 }, (_, index) =>
    withGap(`peer${index}`, index % 6 ? 0 : 0.06 + index * 0.001)
  )
  const gapReason = (
    radar: ReturnType<typeof computeRadarFromSamples>,
    id: string
  ) =>
    radar!.evaluationByGlyphId
      .get(id)!
      .reasons.find((reason) => reason.key === 'gap:x')

  it('accepts an ordinary gap and still flags a wide one', () => {
    const radar = computeRadarFromSamples(
      [...peers, withGap('ordinary', 0.1), withGap('wide', 0.45)],
      bodyBox
    )
    expect(gapReason(radar, 'ordinary')).toBeUndefined()
    expect(gapReason(radar, 'wide')?.zScore).toBeGreaterThan(3)
  })

  it('does not call overlapping parts too tight', () => {
    const radar = computeRadarFromSamples(
      [...peers, withGap('touching', 0)],
      bodyBox,
      undefined,
      {
        source: 'Synthetic residuals',
        residualsByCharacter: {
          touching: { 'gap:x': { value: 0.3, confidence: 1 } },
        },
      }
    )
    expect(gapReason(radar, 'touching')).toBeUndefined()
  })
})

describe('semantic part-interface gap detection', () => {
  it('uses the same leading-part cohort, then falls back to the axis cohort', () => {
    const bodyBox = { top: 880, bottom: -120, unitsPerEm: 1000 }
    const withPartGap = (
      sample: GlyphGeometrySample,
      gapRatio: number,
      firstCharacter = '訁'
    ): GlyphGeometrySample => ({
      ...sample,
      partSpacing: {
        axis: 'horizontal',
        firstCharacter,
        secondCharacter: 'X',
        splitRatio: 0.45,
        gapRatio,
        overlapRatio: 0,
        sampleCount: 64,
      },
    })
    const samples: GlyphGeometrySample[] = []
    for (let index = 0; index < 40; index += 1) {
      samples.push(
        withPartGap(
          makeStratumSample(`peer${index}`, 700, 100000, 0),
          0.05 + (index % 5) * 0.002,
          index < 24 ? '訁' : `part${index}`
        )
      )
    }
    samples.push(
      withPartGap(makeStratumSample('drifted', 700, 100000, 0), 0.12)
    )

    const radar = computeRadarFromSamples(samples, bodyBox)!
    expect(
      radar.evaluationByGlyphId
        .get('drifted')!
        .reasons.some((reason) => reason.key === 'part-gap:x')
    ).toBe(true)
  })

  it('detects a small live-edit drift against the same glyph baseline', () => {
    const bodyBox = { top: 880, bottom: -120, unitsPerEm: 1000 }
    const samples = Array.from({ length: 40 }, (_, index) =>
      makeStratumSample(`peer${index}`, 700, 100000, 0)
    )
    const radar = computeRadarFromSamples(samples, bodyBox)!
    const sample: GlyphGeometrySample = {
      ...samples[0],
      partSpacing: {
        axis: 'horizontal',
        firstCharacter: '訁',
        secondCharacter: '吾',
        splitRatio: 0.45,
        gapRatio: 0.07,
        overlapRatio: 0,
        sampleCount: 64,
      },
    }
    const evaluation = evaluateSampleAgainstRadar(sample, radar, bodyBox, {
      ...sample.partSpacing,
      gapRatio: 0.05,
    })
    expect(
      evaluation.reasons.find((reason) => reason.key === 'part-gap:x')?.basis
    ).toBe('baseline')
    expect(evaluation.score).toBeGreaterThanOrEqual(RADAR_SUSPECT_SCORE)
  })
})

describe('stroke weight detection', () => {
  const bodyBox = { top: 880, bottom: -120, unitsPerEm: 1000 }
  const withWeight = (
    sample: GlyphGeometrySample,
    strokeWidth: number
  ): GlyphGeometrySample => ({
    ...sample,
    ink: { ...sample.ink, strokeWidth },
  })
  const peers = (count: number) =>
    Array.from({ length: count }, (_, index) => {
      const strokeWidth = 70 + ((index % 5) - 2)
      return withWeight(
        makeStratumSample(
          `peer${index}`,
          700,
          strokeWidth * 2000,
          ((index % 7) - 3) * 4
        ),
        strokeWidth
      )
    })

  it.each([
    ['thin', 52, -1],
    ['heavy', 90, 1],
  ])('flags a %s glyph', (id, strokeWidth, sign) => {
    const radar = computeRadarFromSamples(
      [
        ...peers(60),
        withWeight(
          makeStratumSample(id, 700, strokeWidth * 2000, 0),
          strokeWidth
        ),
      ],
      bodyBox
    )!
    expect(radar.suspects.map((suspect) => suspect.glyphId)).toEqual([id])
    const reason = radar.suspects[0].reasons.find(
      (entry) => entry.key === 'ink:stroke'
    )
    expect(Math.sign(reason?.zScore ?? 0)).toBe(sign)
  })

  it('flags two parts drawn at different weights', () => {
    const withParts = (
      sample: GlyphGeometrySample,
      strokeWidths: [number, number]
    ): GlyphGeometrySample => ({
      ...sample,
      partSpacing: {
        axis: 'horizontal',
        firstCharacter: '訁',
        secondCharacter: 'X',
        splitRatio: 0.45,
        gapRatio: 0.05,
        overlapRatio: 0,
        sampleCount: 64,
        strokeWidths,
      },
    })
    const radar = computeRadarFromSamples(
      [
        ...peers(60).map((sample, index) =>
          withParts(sample, [70 + (index % 3), 70])
        ),
        withParts(peers(1)[0], [50, 70]),
      ].map((sample, index) => ({ ...sample, glyphId: `g${index}` })),
      bodyBox
    )!
    expect(
      radar.evaluationByGlyphId.get('g60')!.reasons.map((reason) => reason.key)
    ).toContain('part-stroke:x')
  })

  it('does not call a lighter glyph drifted apart while it is edited', () => {
    const radar = computeRadarFromSamples(peers(40), bodyBox)!
    const baseline = {
      axis: 'horizontal' as const,
      firstCharacter: '訁',
      secondCharacter: '吾',
      splitRatio: 0.45,
      gapRatio: 0.05,
      overlapRatio: 0,
      sampleCount: 64,
      strokeWidths: [70, 70] as [number, number],
    }
    const evaluate = (gapRatio: number, stroke: number) =>
      evaluateSampleAgainstRadar(
        {
          ...peers(1)[0],
          partSpacing: {
            ...baseline,
            gapRatio,
            strokeWidths: [stroke, stroke],
          },
        },
        radar,
        bodyBox,
        baseline
      ).reasons.map((reason) => reason.key)
    // 14 units lighter on a 700-unit face opens the gap by 0.02.
    expect(evaluate(0.07, 56)).not.toContain('part-gap:x')
    expect(evaluate(0.07, 70)).toContain('part-gap:x')
  })
})

describe('reference interval', () => {
  it('accepts anything between the peers and the full reference offset', () => {
    const bodyBox = { top: 880, bottom: -120, unitsPerEm: 1000 }
    const samples = Array.from({ length: 60 }, (_, index) =>
      makeStratumSample(`peer${index}`, 700 + ((index % 5) - 2) * 4, 140000, 0)
    )
    const faceWidths = { full: 560, partial: 610, beyond: 420 }
    const residualsByCharacter: RadarReferenceData['residualsByCharacter'] = {}
    for (const [id, faceWidth] of Object.entries(faceWidths)) {
      samples.push(makeStratumSample(id, faceWidth, 140000, 0))
      residualsByCharacter[id] = {
        'face:widthRatio': { value: -0.14, confidence: 0.6 },
      }
    }
    const radar = computeRadarFromSamples(samples, bodyBox, undefined, {
      source: 'Synthetic residuals',
      residualsByCharacter,
    })!
    const flagsWidth = (id: string) =>
      radar.evaluationByGlyphId
        .get(id)!
        .reasons.some((reason) => reason.key === 'face:widthRatio')
    expect(flagsWidth('full')).toBe(false)
    expect(flagsWidth('partial')).toBe(false)
    expect(flagsWidth('beyond')).toBe(true)
  })
})

describe('characters that are extreme by nature', () => {
  const bodyBox = { top: 880, bottom: -120, unitsPerEm: 1000 }

  it('allows more variation the further a character is from its peers', () => {
    const samples = Array.from({ length: 60 }, (_, index) =>
      makeStratumSample(`peer${index}`, 700 + ((index % 5) - 2) * 4, 140000, 0)
    )
    samples.push(
      makeStratumSample('narrow', 230, 140000, 0),
      makeStratumSample('ordinary', 630, 140000, 0)
    )
    const radar = computeRadarFromSamples(samples, bodyBox, undefined, {
      source: 'Synthetic residuals',
      residualsByCharacter: {
        narrow: { 'face:widthRatio': { value: -0.4, confidence: 1 } },
        ordinary: { 'face:widthRatio': { value: 0, confidence: 1 } },
      },
    })!
    const flagsWidth = (id: string) =>
      radar.evaluationByGlyphId
        .get(id)!
        .reasons.some((reason) => reason.key === 'face:widthRatio')
    expect(flagsWidth('narrow')).toBe(false)
    expect(flagsWidth('ordinary')).toBe(true)
  })

  it('does not judge a flat glyph by its aspect ratio', () => {
    const makeBar = (id: string, height: number): GlyphGeometrySample => {
      const sample = makeStratumSample(id, 900, 80000, 0)
      const bounds = {
        ...sample.bounds,
        yMin: 380 - height / 2,
        yMax: 380 + height / 2,
      }
      return {
        ...sample,
        bounds,
        ink: { ...sample.ink, bounds },
      }
    }
    const radar = computeRadarFromSamples(
      [
        ...Array.from({ length: 40 }, (_, index) =>
          makeBar(`bar${index}`, 88 + (index % 5))
        ),
        makeBar('一', 76),
      ],
      bodyBox
    )!
    expect(radar.suspects.some((suspect) => suspect.glyphId === '一')).toBe(
      false
    )
  })

  it('finds a misplaced glyph among peers with uneven natural balance', () => {
    const residualsByCharacter: RadarReferenceData['residualsByCharacter'] = {}
    const makePlaced = (id: string, natural: number, drift: number) => {
      residualsByCharacter[id] = {
        'balance:centroidY': { value: natural, confidence: 1 },
      }
      return makeStratumSample(
        id,
        700,
        100000,
        0,
        'branching',
        380 + (natural + drift) * 1000
      )
    }
    const samples = Array.from({ length: 60 }, (_, index) =>
      makePlaced(
        `peer${index}`,
        ((index % 7) - 3) * 0.03,
        ((index % 5) - 2) * 0.002
      )
    )
    samples.push(makePlaced('一', 0, 0.08), makePlaced('下', 0.09, 0))
    const radar = computeRadarFromSamples(samples, bodyBox, undefined, {
      source: 'Synthetic residuals',
      residualsByCharacter,
    })!
    const suspects = radar.suspects.map((suspect) => suspect.glyphId)
    expect(suspects).toEqual(['一'])
  })
})

describe('simple characters', () => {
  const bodyBox = { top: 880, bottom: -120, unitsPerEm: 1000 }
  const peers = Array.from({ length: 40 }, (_, index) =>
    makeStratumSample(`peer${index}`, 700, 100000, ((index % 5) - 2) * 4)
  )
  const withOutline = (
    sample: GlyphGeometrySample,
    ink: Partial<GlyphGeometrySample['ink']> = {}
  ): GlyphGeometrySample => {
    const outlineX = (sample.bounds.xMin + sample.bounds.xMax) / 2
    return { ...sample, ink: { ...sample.ink, outlineX, ...ink } }
  }

  it('does not take the heavy end of a serif stroke for a leaning glyph', () => {
    // A thin bar with a triangle on its right end.
    const heng = [
      { x: 50, y: 400 },
      { x: 950, y: 400 },
      { x: 910, y: 460 },
      { x: 870, y: 425 },
      { x: 50, y: 425 },
    ]
    const { centroidX, outlineX } = computeInkMoments([heng])!
    expect(centroidX).toBeGreaterThan(510)
    expect(Math.abs(outlineX - 500)).toBeLessThan((centroidX - 500) / 2)

    const serif = makeStratumSample('一', 700, 100000, 0)
    const leaning = makeStratumSample('歪', 700, 100000, 0)
    const radar = computeRadarFromSamples(
      [
        ...peers.map((sample) => withOutline(sample)),
        withOutline(serif, { centroidX: 580 }),
        withOutline(leaning, { centroidX: 580, outlineX: 575 }),
      ],
      bodyBox
    )!
    const keysOf = (id: string) =>
      radar.evaluationByGlyphId.get(id)!.reasons.map(({ key }) => key)
    expect(keysOf('一')).toEqual([])
    expect(keysOf('歪')).toEqual(['balance:centroidX'])
  })

  it('accepts a narrow glyph that is centred unlike in the reference font', () => {
    const residuals = {
      'face:widthRatio': -0.2,
      'bearing:left': 0,
      'bearing:right': 0.2,
    }
    const radar = computeRadarFromSamples(
      [
        ...peers,
        makeStratumSample('月', 500, 100000, 0),
        makeStratumSample('歪', 500, 100000, 100),
      ],
      bodyBox,
      undefined,
      {
        source: 'Synthetic residuals',
        residualsByCharacter: { 月: residuals, 歪: residuals },
      }
    )!
    const keysOf = (id: string) =>
      radar.evaluationByGlyphId.get(id)!.reasons.map(({ key }) => key)
    expect(keysOf('月')).not.toContain('bearing:left:branching')
    expect(keysOf('歪')).toContain('bearing:left:branching')
  })
})

describe('reference residual style adaptation', () => {
  it('learns a narrower per-glyph width-residual amplitude from the current font', () => {
    const bodyBox = { top: 880, bottom: -120, unitsPerEm: 1000 }
    const residualsByCharacter: RadarReferenceData['residualsByCharacter'] = {}
    const samples = Array.from({ length: 160 }, (_, index) => {
      const referenceResidual = ((index % 17) - 8) * 0.01
      const id = `adapt${index}`
      residualsByCharacter[id] = {
        'face:widthRatio': { value: referenceResidual, confidence: 1 },
      }
      return makeStratumSample(
        id,
        700 + referenceResidual * 1000 * 0.25,
        100000,
        0
      )
    })
    const radar = computeRadarFromSamples(samples, bodyBox, undefined, {
      source: 'Synthetic wide reference',
      defaultConfidence: 1,
      residualsByCharacter,
    })!

    expect(radar.referenceStyleScales['face:widthRatio']).toBeCloseTo(0.25, 1)
    expect(radar.suspects).toHaveLength(0)
  })
})

describe('flattenContour', () => {
  it('keeps straight segments as-is', () => {
    const polygon = flattenContour([
      { x: 0, y: 0, kind: 'oncurve', segmentType: 'line' },
      { x: 100, y: 0, kind: 'oncurve', segmentType: 'line' },
      { x: 100, y: 100, kind: 'oncurve', segmentType: 'line' },
    ])
    expect(polygon.length).toBeGreaterThanOrEqual(3)
  })
})
