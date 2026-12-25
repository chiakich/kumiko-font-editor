import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import i18n from '@/i18n'
import { buildRadarAdvice } from '@/lib/qualityCheck/radarAdvice'
import type { RadarReason } from '@/lib/qualityCheck/qualityRadar'

const makeReason = (overrides: Partial<RadarReason>): RadarReason => ({
  key: 'bearing:top:branching',
  label: '頂部樹枝筆畫邊距',
  dimension: 'boundary',
  format: 'units',
  basis: 'peers',
  value: 153,
  median: 80,
  p10: 60,
  p90: 100,
  zScore: 2.8,
  ...overrides,
})

const KEYS = [
  'bearing:symmetryH',
  'bearing:left:framing',
  'bearing:right:framing',
  'bearing:top:framing',
  'bearing:bottom:framing',
  'face:widthRatio',
  'face:heightRatio',
  'gap:x',
  'gap:y',
  'part-gap:x',
  'part-gap:y',
  'ink:toFace',
  'ink:toEm',
  'ink:stroke',
  'part-stroke:x',
  'part-stroke:y',
  'balance:centroidX',
  'balance:centroidY',
]
const PART_KEYS = [
  'same-part:stroke:horizontal:0',
  'same-part:edge:horizontal:0',
  'same-part:edge:vertical:0',
]

describe('buildRadarAdvice', () => {
  beforeEach(() => i18n.changeLanguage('zh-TW'))
  afterEach(() => i18n.changeLanguage('zh-TW'))

  it('gives no huge number for a hairline', async () => {
    const hairline = makeReason({
      key: 'ink:stroke',
      dimension: 'ink',
      value: 1,
      median: 100,
      zScore: -5,
    })
    const inPart = {
      ...hairline,
      key: 'same-part:stroke:horizontal:0',
      basis: 'same-part' as const,
      part: '木',
    }
    expect(buildRadarAdvice(hairline).action).toBe('將筆畫加粗很多')
    expect(buildRadarAdvice(inPart).action).toBe('將「木」加粗很多')
    await i18n.changeLanguage('en')
    expect(buildRadarAdvice(hairline).action).toBe(
      'Make the strokes much bolder'
    )
  })

  it('can say everything in English', async () => {
    await i18n.changeLanguage('en')
    const bases = ['peers', 'reference', 'baseline'] as const
    const reasons = [
      ...KEYS.flatMap((key) => bases.map((basis) => ({ key, basis }))),
      ...PART_KEYS.map((key) => ({ key, basis: 'same-part' as const })),
    ].flatMap((reason) =>
      [3, -3].map((zScore) => makeReason({ ...reason, zScore, part: 'X' }))
    )
    for (const reason of reasons) {
      const { title, detail, action } = buildRadarAdvice(reason)
      const text = `${title} ${detail} ${action}`
      expect(text).not.toMatch(/\p{Script=Han}|radarAdvice|\{\{|null/u)
    }
  })

  it('describes excessive top bearing with direction and delta', () => {
    const advice = buildRadarAdvice(makeReason({}))
    expect(advice.title).toContain('頂部')
    expect(advice.title).toContain('多')
    expect(advice.action).toContain('往上延伸')
    expect(advice.action).toContain('73')
    expect(advice.detail).toContain('60–100')
  })

  it('flips direction for negative z-score', () => {
    const advice = buildRadarAdvice(makeReason({ value: 20, zScore: -2.6 }))
    expect(advice.title).toContain('少')
    expect(advice.action).toContain('往下收')
  })

  it('maps severity from z-score magnitude', () => {
    expect(buildRadarAdvice(makeReason({ zScore: 2.1 })).severity).toBe(
      'notice'
    )
    expect(buildRadarAdvice(makeReason({ zScore: -3.2 })).severity).toBe(
      'warning'
    )
  })

  it('describes framing symmetry offset without hitting the per-side path', () => {
    // 回歸：bearing:symmetryH 帶 bearing: 前綴，曾被逐側邊距分支
    // 攔截並以 'symmetryH' 查 BEARING_ACTIONS 而拋例外
    const advice = buildRadarAdvice(
      makeReason({
        key: 'bearing:symmetryH',
        label: '左右置中偏移',
        dimension: 'balance',
        value: 80,
        median: 0,
        p10: -10,
        p90: 10,
        zScore: 3.1,
      })
    )
    expect(advice.title).toContain('未視覺置中')
    expect(advice.title).toContain('偏右')
    // 建議平移量 = (80 − 0) / 2
    expect(advice.action).toContain('往左')
    expect(advice.action).toContain('40')
  })

  it('names reference-adjusted expectations in balance advice', () => {
    const advice = buildRadarAdvice(
      makeReason({
        key: 'balance:centroidY',
        label: '重心垂直偏移',
        dimension: 'balance',
        format: 'percent',
        basis: 'reference',
        value: -0.13,
        median: -0.09,
        p10: -0.1,
        p90: -0.08,
        zScore: -2.7,
      })
    )
    expect(advice.title).toContain('參考結構校正值')
    expect(advice.title).toContain('偏低')
    expect(advice.detail).toContain('-10.0%–-8.0%')
  })

  it('describes live part-spacing drift against the pre-edit glyph', () => {
    const advice = buildRadarAdvice(
      makeReason({
        key: 'part-gap:x',
        label: '左右部件介面間距',
        dimension: 'proportion',
        format: 'percent',
        basis: 'baseline',
        value: 0.08,
        median: 0.05,
        p10: 0.046,
        p90: 0.054,
        zScore: 4,
      })
    )
    expect(advice.title).toContain('左右部件')
    expect(advice.title).toContain('偏開')
    expect(advice.action).toContain('互相靠攏')
    expect(advice.detail).toContain('編輯前的字形')
  })

  it('says how much to change the stroke weight', () => {
    const advice = buildRadarAdvice(
      makeReason({
        key: 'ink:stroke',
        dimension: 'ink',
        format: 'percent',
        value: 0.056,
        median: 0.07,
        zScore: -4,
      })
    )
    expect(advice.title).toContain('偏細')
    expect(advice.action).toContain('加粗約 25%')
  })

  it('names the lighter part when two parts differ in weight', () => {
    const advice = buildRadarAdvice(
      makeReason({
        key: 'part-stroke:x',
        dimension: 'ink',
        format: 'ratio',
        value: 0.8,
        median: 1,
        zScore: -4,
      })
    )
    expect(advice.title).toContain('左側部件')
    expect(advice.title).toContain('偏細')
    expect(advice.action).toContain('將左側部件加粗')
  })

  it.each([
    ['stroke:horizontal:0', 40, '偏細', '加粗約 100%'],
    ['stroke:horizontal:0', 160, '偏粗', '調細約 50%'],
    ['edge:horizontal:0', 120, '更靠右', '往左移約 40'],
    ['edge:horizontal:1', 120, '更靠左', '往右移約 40'],
    ['edge:vertical:0', 120, '更靠上', '往下移約 40'],
    ['edge:vertical:1', 40, '更靠下', '往上移約 40'],
    ['place:horizontal:1', 120, '更靠上', '往下移約 40'],
    ['place:vertical:0', 40, '更靠左', '往右移約 40'],
  ])(
    'compares a part with the same part: %s %d',
    (key, value, title, action) => {
      const advice = buildRadarAdvice(
        makeReason({
          key: `same-part:${key}`,
          basis: 'same-part',
          part: '氵',
          value,
          zScore: value - 80,
        })
      )
      expect(advice.title).toContain('「氵」')
      expect(advice.title).toContain(title)
      expect(advice.action).toContain(action)
      expect(advice.detail).toContain('其他字裡的「氵」常見 60–100')
    }
  )
})
