import type { GlyphGeometrySample } from '@/lib/qualityCheck/glyphSampling'
import type {
  PartSpacingMetrics,
  SemanticPartLayout,
} from '@/lib/qualityCheck/partSpacingMetrics'
import type {
  RadarDimension,
  RadarValueFormat,
  RadarFeatureValue,
  RadarReferenceFeatureKey,
  RadarReferenceData,
  RadarStrata,
} from '@/lib/qualityCheck/radarTypes'
export type {
  RadarDimension,
  RadarValueFormat,
  RadarFeatureValue,
  RadarRobustStat,
  RadarReferenceFeatureKey,
  RadarReferenceResidual,
  RadarReferenceResidualInput,
  RadarReferenceData,
  RadarComplexityWindow,
  RadarStrata,
} from '@/lib/qualityCheck/radarTypes'
import {
  ANY_COHORT,
  collectGlyphFeatures,
  featureStatKeys,
  isPlacementFeature,
} from '@/lib/qualityCheck/radarFeatureCollection'
import {
  buildStrata,
  correctedStatKey,
  glyphComplexity,
  nearestWindow,
  radarZScore,
} from '@/lib/qualityCheck/radarStatistics'
import {
  buildSamePartGroups,
  findSamePartDeviations,
  type SamePartDeviation,
  type SamePartGroups,
  type SamePartMeasure,
} from '@/lib/qualityCheck/samePart'
import {
  buildReferenceStyleScales,
  referenceFeatureKeyOf,
  centredResidual,
  referenceResidualRange,
  shiftStat,
} from '@/lib/qualityCheck/radarReferenceModel'
export {
  RADAR_REFERENCE_FEATURE_KEYS,
  referenceFeatureKeyOf,
} from '@/lib/qualityCheck/radarReferenceModel'
export {
  buildRobustStat,
  glyphComplexity,
  radarZScore,
} from '@/lib/qualityCheck/radarStatistics'

/**
 * Font Quality Radar：以同一套字體自身的統計分布為基準的
 * 幾何離群偵測（outlier detection），不是美學評分。
 * 每個特徵以 median/MAD 計算 robust z-score，
 * 偏離群體越遠的字越值得人工檢查。
 */

export const radarDimensionLabels: Record<RadarDimension, string> = {
  boundary: '邊界一致性',
  proportion: '字面比例',
  ink: '墨量穩定',
  balance: '視覺重心',
}

export interface RadarReason {
  key: string
  label: string
  dimension: RadarDimension
  format: RadarValueFormat
  /** 這項建議使用的尺：複雜度相近母體、或參考字體 residual 校正 */
  basis: RadarBasis
  value: number
  /** 比較母體（複雜度相鄰視窗）的中位數與 80% 區間 */
  median: number
  p10: number
  p90: number
  zScore: number
  /** 同比較組中最接近中位數的參照字，供 UI 對照「正常長怎樣」 */
  peerCharacters?: string[]
  /** The part that differs from the same part in other glyphs */
  part?: string
}

export interface RadarGlyphEvaluation {
  glyphId: string
  glyphName: string
  character: string
  /** 各維度最大偏離的平方和；0 表示完全落在群體內 */
  score: number
  reasons: RadarReason[]
}

export type RadarBasis = 'peers' | 'reference' | 'baseline' | 'same-part'

export interface RadarDimensionScore {
  dimension: RadarDimension
  /** 0–100：該維度下「無明顯離群特徵」的字形比例 */
  score: number
  outlierCount: number
}

export interface RadarAnalysis {
  sampleCount: number
  strata: RadarStrata
  /** 參考字體 residual 資料；用來把目前字體同儕 median 平移到該字的結構期待值 */
  referenceData: RadarReferenceData | null
  /** 目前字體相對參考字體的 residual 振幅；窄體／異形風格可自動收縮。 */
  referenceStyleScales: Partial<Record<RadarReferenceFeatureKey, number>>
  /** 風格映射後仍無法解釋的字別差異，作為 reference z-score 尺度下限。 */
  referenceStyleErrors: Partial<Record<RadarReferenceFeatureKey, number>>
  /** 母體中被 GlyphWiki 組成資料判定為包圍結構的字（即時評分路徑沿用同一分類） */
  enclosureCharacters: Set<string>
  /** 即時取樣沿用母體分析時相同的語意部件分界。 */
  partLayoutsByCharacter: Map<string, SemanticPartLayout>
  /** 編輯中的字以母體快照內同一字的介面間距作為敏感基準。 */
  partSpacingBaselineByGlyphId: Map<string, PartSpacingMetrics>
  samePartGroups: SamePartGroups
  dimensionScores: RadarDimensionScore[]
  overallScore: number
  /** 依風險分數排序的可疑字形（score ≥ RADAR_SUSPECT_SCORE） */
  suspects: RadarGlyphEvaluation[]
  evaluationByGlyphId: Map<string, RadarGlyphEvaluation>
}

/** 特徵 |z| 達此值列入異常原因 */
export const RADAR_REASON_Z = 2
/** 特徵 |z| 達此值將該字計入維度離群 */
export const RADAR_OUTLIER_Z = 2.5
/** 風險分數達此值才列入可疑字（單維度 z≥3 或多維度中度偏離） */
export const RADAR_SUSPECT_SCORE = 1

// Below this, many cohorts are still too small to judge and misses are common.
export const RADAR_RELIABLE_SAMPLES = 300
/** 單一特徵計分時 |z| 封頂，避免極端字以天文數字霸佔排名 */
export const RADAR_Z_CAP = 8
const MIN_RADAR_SAMPLES = 20
/**
 * peer-mismatch 折扣強度：字的複雜度在視窗內 |z| 每超出 1 一個單位，
 * 特徵 z 分數的折扣分母加 0.5。視窗已經很局部，只需弱折扣處理
 * 排序兩端（最簡單/最複雜的一批字）視窗內仍偏斜的殘餘問題。
 */
const PEER_MISMATCH_RATE = 0.5

// The coarse fallback mixes frame types, so trust it less.
const COARSE_COHORT_SHRINK = 0.8

// The more unusual a glyph is by nature, the more fonts disagree about it.
const NATURAL_OFFSET_SPREAD = 0.35

/** 批次同儕檢查較保守；小幅移動由編輯階段的同字 baseline 負責。 */
const PART_GAP_PEER_Z_OFFSET = 0.75
// No reference residual covers stroke width, so allow for natural variation.
const STROKE_Z_OFFSET = 0.5
const PART_GAP_DRIFT_FLOOR = 0.004
const PART_SEPARATION_DRIFT_FLOOR = 0.002

const meanStroke = ({ strokeWidths }: PartSpacingMetrics) =>
  strokeWidths ? (strokeWidths[0] + strokeWidths[1]) / 2 : 0

// The facing strokes rarely change by exactly the part's mean stroke change.
const STROKE_CHANGE_SLACK = 0.4

// Changing the weight moves the facing edges although the parts stay put.
const partGapDrift = (
  { bounds }: GlyphGeometrySample,
  current: PartSpacingMetrics,
  baseline: PartSpacingMetrics
) => {
  const faceSize =
    current.axis === 'horizontal'
      ? bounds.xMax - bounds.xMin
      : bounds.yMax - bounds.yMin
  const strokeChange =
    (meanStroke(current) - meanStroke(baseline)) / Math.max(1, faceSize)
  return (
    current.gapRatio -
    baseline.gapRatio +
    strokeChange -
    STROKE_CHANGE_SLACK * Math.abs(strokeChange)
  )
}

const RADAR_DIMENSIONS: RadarDimension[] = [
  'boundary',
  'proportion',
  'ink',
  'balance',
]

interface FeatureEvaluation {
  score: number
  reasons: RadarReason[]
  outlierDimensions: Set<RadarDimension>
}

const SAME_PART_LABELS: Record<SamePartMeasure, string> = {
  stroke: '筆畫粗細',
  edge: '外側邊界',
  place: '位置',
  size: '大小',
}

const samePartReason = (deviation: SamePartDeviation): RadarReason => ({
  key: `same-part:${deviation.measure}:${deviation.axis}:${deviation.index}`,
  label: `「${deviation.part}」的${SAME_PART_LABELS[deviation.measure]}`,
  dimension: deviation.dimension,
  format: 'units',
  basis: 'same-part',
  value: deviation.value,
  median: deviation.median,
  p10: deviation.p10,
  p90: deviation.p90,
  zScore: deviation.zScore,
  peerCharacters: deviation.peerCharacters,
  part: deviation.part,
})

// Only a deviation that every ruler sees, and in the same direction.
const weakest = <T extends { zScore: number }>(rulers: T[]): T => {
  const found = rulers.reduce((best, ruler) =>
    Math.abs(ruler.zScore) < Math.abs(best.zScore) ? ruler : best
  )
  return rulers.some((ruler) => ruler.zScore * found.zScore <= 0)
    ? { ...found, zScore: 0 }
    : found
}

const evaluateFeatures = (
  sample: GlyphGeometrySample,
  features: RadarFeatureValue[],
  complexity: number,
  strata: RadarStrata,
  referenceData: RadarReferenceData | null,
  referenceStyleScales: Partial<Record<RadarReferenceFeatureKey, number>>,
  referenceStyleErrors: Partial<Record<RadarReferenceFeatureKey, number>>,
  samePartGroups: SamePartGroups,
  unitsPerEm: number
): FeatureEvaluation => {
  const reasons: RadarReason[] = []
  const outlierDimensions = new Set<RadarDimension>()
  const window = nearestWindow(strata, complexity)
  if (!window) {
    return { score: 0, reasons, outlierDimensions }
  }

  // peer-mismatch 折扣：字的複雜度離視窗中心越遠，尺寸類比較越不可信
  // （延伸性：字面大小、邊距、墨量本來就隨複雜度變動），z 等比收縮。
  // balance 維度不折扣：置中與重心不隨複雜度共變，簡單字也該放對位置，
  // 且畫壞的字複雜度本身常是偏的，折扣會遮蔽它的置中錯誤。
  const complexityZ = radarZScore(complexity, window.complexityStat)
  const peerShrink =
    1 / (1 + PEER_MISMATCH_RATE * Math.max(0, Math.abs(complexityZ) - 1))

  // 同維度特徵高度共線（字面小 → 邊距/寬比/長寬比/密度全偏），
  // 每維度只取最大偏離計分，避免同一件事疊計多次
  const maxExcessByDimension = new Map<RadarDimension, number>()
  const rate = (feature: RadarFeatureValue) => {
    const statKey = featureStatKeys(feature).find((key) =>
      window.statsByKey.has(key)
    )
    const peerStat = statKey ? window.statsByKey.get(statKey) : undefined
    if (!statKey || !peerStat) {
      return null
    }
    const residualRange = referenceResidualRange(
      referenceData,
      referenceStyleScales,
      sample.character,
      feature,
      unitsPerEm
    )
    const floor = feature.scaleFloor ?? 0
    const shrink = feature.dimension === 'balance' ? 1 : peerShrink
    if (!residualRange) {
      const zScore = radarZScore(feature.value, peerStat, floor) * shrink
      return { statKey, basis: 'peers' as RadarBasis, stat: peerStat, zScore }
    }
    const [nearOffset, fullOffset] = residualRange
    const spread = NATURAL_OFFSET_SPREAD * Math.abs(fullOffset)
    const correctedStat = window.statsByKey.get(correctedStatKey(feature.key))
    if (correctedStat) {
      const stat = shiftStat(correctedStat, fullOffset, 0, spread)
      const zScore = radarZScore(feature.value, stat, floor)
      return { statKey, basis: 'reference' as RadarBasis, stat, zScore }
    }
    const referenceKey = referenceFeatureKeyOf(feature.key)
    const styleError = referenceKey
      ? (referenceStyleErrors[referenceKey] ?? 0)
      : 0
    const against = (offset: number) => {
      const stat = shiftStat(peerStat, offset, styleError, spread)
      const zScore = radarZScore(feature.value, stat, floor)
      return { statKey, basis: 'reference' as RadarBasis, stat, zScore }
    }
    const rulers = [against(fullOffset)]
    if (isPlacementFeature(feature)) {
      // One reference font's placement habits alone must not flag a glyph.
      const stat = shiftStat(peerStat, 0, 0, spread)
      const zScore = radarZScore(feature.value, stat, floor) * shrink
      rulers.unshift({ statKey, basis: 'peers', stat, zScore })
    } else {
      rulers.unshift(against(nearOffset))
    }
    const centred = centredResidual(
      referenceData,
      sample.character,
      feature,
      unitsPerEm
    )
    if (centred !== null) {
      rulers.push(against(centred))
    }
    return weakest(rulers)
  }

  for (const feature of features) {
    const own = rate(feature)
    if (!own) {
      continue
    }
    const check = feature.crossCheck && rate(feature.crossCheck)
    const { statKey, basis, stat } = own
    let zScore = check ? weakest([own, check]).zScore : own.zScore
    if (statKey.endsWith(`@${ANY_COHORT}`)) {
      zScore *= COARSE_COHORT_SHRINK
    }
    // A gap of 0 cannot tell how tight the parts are.
    if (/^(part-)?gap:/.test(feature.key) && zScore < 0) {
      zScore = 0
    } else if (feature.key.startsWith('part-gap:')) {
      zScore = Math.max(0, zScore - PART_GAP_PEER_Z_OFFSET)
    } else if (feature.key.includes('stroke')) {
      zScore =
        Math.sign(zScore) * Math.max(0, Math.abs(zScore) - STROKE_Z_OFFSET)
    }
    const excess = Math.min(Math.abs(zScore), RADAR_Z_CAP) - RADAR_REASON_Z
    if (excess > 0) {
      const previous = maxExcessByDimension.get(feature.dimension) ?? 0
      if (excess > previous) {
        maxExcessByDimension.set(feature.dimension, excess)
      }
      const peerCharacters = (window.exemplarsByKey.get(statKey) ?? []).filter(
        (character) => character !== sample.character
      )
      reasons.push({
        key: feature.key,
        label: feature.label,
        dimension: feature.dimension,
        format: feature.format,
        basis,
        value: feature.value,
        median: stat.median,
        p10: stat.p10,
        p90: stat.p90,
        zScore,
        peerCharacters: peerCharacters.length > 0 ? peerCharacters : undefined,
      })
    }
    if (Math.abs(zScore) >= RADAR_OUTLIER_Z) {
      outlierDimensions.add(feature.dimension)
    }
  }

  for (const deviation of findSamePartDeviations(
    sample,
    samePartGroups,
    unitsPerEm
  )) {
    const { dimension, zScore } = deviation
    const excess = Math.min(Math.abs(zScore), RADAR_Z_CAP) - RADAR_REASON_Z
    if (excess > 0) {
      maxExcessByDimension.set(
        dimension,
        Math.max(excess, maxExcessByDimension.get(dimension) ?? 0)
      )
      reasons.push(samePartReason(deviation))
    }
    if (Math.abs(zScore) >= RADAR_OUTLIER_Z) {
      outlierDimensions.add(dimension)
    }
  }

  let score = 0
  for (const excess of maxExcessByDimension.values()) {
    score += excess * excess
  }

  reasons.sort((left, right) => Math.abs(right.zScore) - Math.abs(left.zScore))
  return { score, reasons, outlierDimensions }
}

/**
 * 以既有母體基準即時評估單一字形：編輯中的字每動一筆都會偏離快取的
 * evaluationByGlyphId，這條路徑讓 UI 拿「凍結的尺」量「正在動的筆」。
 */
export const evaluateSampleAgainstRadar = (
  sample: GlyphGeometrySample,
  radar: Pick<
    RadarAnalysis,
    | 'strata'
    | 'enclosureCharacters'
    | 'referenceData'
    | 'referenceStyleScales'
    | 'referenceStyleErrors'
    | 'samePartGroups'
  >,
  bodyBox: { top: number; bottom: number; unitsPerEm: number },
  partSpacingBaseline?: PartSpacingMetrics | null
): RadarGlyphEvaluation => {
  const unitsPerEm = bodyBox.unitsPerEm
  const bodyCenterY = (bodyBox.top + bodyBox.bottom) / 2
  const evaluation = evaluateFeatures(
    sample,
    collectGlyphFeatures(
      sample,
      unitsPerEm,
      bodyCenterY,
      radar.enclosureCharacters.has(sample.character)
    ),
    glyphComplexity(sample, unitsPerEm),
    radar.strata,
    radar.referenceData,
    radar.referenceStyleScales,
    radar.referenceStyleErrors,
    radar.samePartGroups,
    unitsPerEm
  )
  let score = evaluation.score
  const reasons = [...evaluation.reasons]
  const partSpacing = sample.partSpacing
  if (
    partSpacing &&
    partSpacingBaseline &&
    partSpacing.axis === partSpacingBaseline.axis &&
    partSpacing.gapRatio >= 0 &&
    partSpacingBaseline.gapRatio >= 0
  ) {
    const gapDelta = partGapDrift(sample, partSpacing, partSpacingBaseline)
    const separationDelta =
      partSpacing.separationRatio !== undefined &&
      partSpacingBaseline.separationRatio !== undefined
        ? partSpacing.separationRatio - partSpacingBaseline.separationRatio
        : Number.NEGATIVE_INFINITY
    const gapZ = gapDelta / PART_GAP_DRIFT_FLOOR
    const separationZ = separationDelta / PART_SEPARATION_DRIFT_FLOOR
    const usesSeparation = separationZ > gapZ
    const zScore = Math.max(gapZ, separationZ)
    if (zScore > RADAR_REASON_Z) {
      const currentValue = usesSeparation
        ? (partSpacing.separationRatio ?? partSpacing.gapRatio)
        : partSpacing.gapRatio
      const baselineValue = usesSeparation
        ? (partSpacingBaseline.separationRatio ?? partSpacingBaseline.gapRatio)
        : partSpacingBaseline.gapRatio
      const driftFloor = usesSeparation
        ? PART_SEPARATION_DRIFT_FLOOR
        : PART_GAP_DRIFT_FLOOR
      const key =
        partSpacing.axis === 'horizontal' ? 'part-gap:x' : 'part-gap:y'
      const reason: RadarReason = {
        key,
        label:
          partSpacing.axis === 'horizontal'
            ? '左右部件介面間距'
            : '上下部件介面間距',
        dimension: 'proportion',
        format: 'percent',
        basis: 'baseline',
        value: currentValue,
        median: baselineValue,
        p10: baselineValue - driftFloor,
        p90: baselineValue + driftFloor,
        zScore,
      }
      const existingIndex = reasons.findIndex((entry) => entry.key === key)
      if (existingIndex === -1) {
        reasons.push(reason)
      } else if (zScore > Math.abs(reasons[existingIndex].zScore)) {
        reasons[existingIndex] = reason
      }
      const excess = Math.min(zScore, RADAR_Z_CAP) - RADAR_REASON_Z
      score += excess * excess
    }
  }
  reasons.sort((left, right) => Math.abs(right.zScore) - Math.abs(left.zScore))
  return {
    glyphId: sample.glyphId,
    glyphName: sample.glyphName,
    character: sample.character,
    score,
    reasons,
  }
}

/**
 * 核心：從統一取樣得到的 sample 計算離群分析。
 * sample 已含 ink，故不重複攤平、不依賴 store，可在 Worker 執行。
 */
export const computeRadarFromSamples = (
  samples: GlyphGeometrySample[],
  bodyBox: { top: number; bottom: number; unitsPerEm: number },
  semanticEnclosureChars?: ReadonlySet<string>,
  referenceData?: RadarReferenceData | null
): RadarAnalysis | null => {
  if (samples.length < MIN_RADAR_SAMPLES) {
    return null
  }

  const unitsPerEm = bodyBox.unitsPerEm
  const bodyCenterY = (bodyBox.top + bodyBox.bottom) / 2

  // 只保留母體中實際出現的包圍字，即時評分路徑用同一份分類
  const enclosureCharacters = new Set<string>()
  const partLayoutsByCharacter = new Map<string, SemanticPartLayout>()
  const partSpacingBaselineByGlyphId = new Map<string, PartSpacingMetrics>()
  for (const sample of samples) {
    if (sample.character && semanticEnclosureChars?.has(sample.character)) {
      enclosureCharacters.add(sample.character)
    }
    if (sample.partSpacing) {
      partSpacingBaselineByGlyphId.set(sample.glyphId, sample.partSpacing)
      partLayoutsByCharacter.set(sample.character, {
        axis: sample.partSpacing.axis,
        firstCharacter: sample.partSpacing.firstCharacter,
        secondCharacter: sample.partSpacing.secondCharacter,
        splitRatio: sample.partSpacing.splitRatio,
      })
    }
  }

  const glyphFeatures = samples.map((sample) => ({
    sample,
    complexity: glyphComplexity(sample, unitsPerEm),
    features: collectGlyphFeatures(
      sample,
      unitsPerEm,
      bodyCenterY,
      enclosureCharacters.has(sample.character)
    ),
  }))

  // Balance is compared after removing each character's natural offset.
  const strata = buildStrata(glyphFeatures, (character, feature) =>
    feature.dimension === 'balance'
      ? (referenceResidualRange(
          referenceData,
          {},
          character,
          feature,
          unitsPerEm
        )?.[1] ?? null)
      : null
  )
  const referenceStyleModel = buildReferenceStyleScales(
    glyphFeatures,
    strata,
    referenceData ?? null,
    unitsPerEm
  )

  const samePartGroups = buildSamePartGroups(samples, unitsPerEm)
  const evaluationByGlyphId = new Map<string, RadarGlyphEvaluation>()
  const dimensionOutliers: Record<RadarDimension, number> = {
    boundary: 0,
    proportion: 0,
    ink: 0,
    balance: 0,
  }

  for (const entry of glyphFeatures) {
    const { score, reasons, outlierDimensions } = evaluateFeatures(
      entry.sample,
      entry.features,
      entry.complexity,
      strata,
      referenceData ?? null,
      referenceStyleModel.scales,
      referenceStyleModel.errors,
      samePartGroups,
      unitsPerEm
    )
    for (const dimension of outlierDimensions) {
      dimensionOutliers[dimension] += 1
    }
    evaluationByGlyphId.set(entry.sample.glyphId, {
      glyphId: entry.sample.glyphId,
      glyphName: entry.sample.glyphName,
      character: entry.sample.character,
      score,
      reasons,
    })
  }

  const sampleCount = glyphFeatures.length
  const dimensionScores = RADAR_DIMENSIONS.map((dimension) => ({
    dimension,
    score: Math.round(100 * (1 - dimensionOutliers[dimension] / sampleCount)),
    outlierCount: dimensionOutliers[dimension],
  }))
  const overallScore = Math.round(
    dimensionScores.reduce((total, entry) => total + entry.score, 0) /
      dimensionScores.length
  )

  const suspects = [...evaluationByGlyphId.values()]
    .filter((evaluation) => evaluation.score >= RADAR_SUSPECT_SCORE)
    .sort((left, right) => right.score - left.score)

  return {
    sampleCount,
    strata,
    referenceData: referenceData ?? null,
    referenceStyleScales: referenceStyleModel.scales,
    referenceStyleErrors: referenceStyleModel.errors,
    enclosureCharacters,
    partLayoutsByCharacter,
    partSpacingBaselineByGlyphId,
    samePartGroups,
    dimensionScores,
    overallScore,
    suspects,
    evaluationByGlyphId,
  }
}

export const formatRadarValue = (
  value: number,
  format: RadarValueFormat
): string => {
  if (format === 'units') {
    return `${Math.round(value)}`
  }
  if (format === 'percent') {
    return `${(value * 100).toFixed(1)}%`
  }
  return value.toFixed(2)
}

export const formatRadarReason = (reason: RadarReason) =>
  `${reason.label} ${formatRadarValue(reason.value, reason.format)}（同層中位 ${formatRadarValue(reason.median, reason.format)}，z ${reason.zScore.toFixed(1)}）`
