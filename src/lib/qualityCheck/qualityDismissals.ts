import {
  RADAR_REASON_Z,
  RADAR_Z_CAP,
  type RadarDimension,
  type RadarGlyphEvaluation,
} from '@/lib/qualityCheck/qualityRadar'

// What the designer called "not a problem": how far off each feature was then.
export type GlyphDismissals = Record<string, number>
export type QualityDismissals = Record<string, GlyphDismissals>

// The scale moves a little with every glyph that is drawn, so only a clearly
// larger deviation is a new problem.
const REAPPEAR_Z = 1.5

export const dismissReasons = (
  { reasons }: RadarGlyphEvaluation,
  before: GlyphDismissals = {}
): GlyphDismissals => ({
  ...before,
  ...Object.fromEntries(reasons.map(({ key, zScore }) => [key, zScore])),
})

export const withoutDismissed = (
  evaluation: RadarGlyphEvaluation,
  dismissed: GlyphDismissals | undefined
): RadarGlyphEvaluation => {
  if (!dismissed) return evaluation
  const reasons = evaluation.reasons.filter(({ key, zScore }) => {
    const before = dismissed[key]
    return (
      before === undefined ||
      Math.sign(before) !== Math.sign(zScore) ||
      Math.abs(zScore) > Math.abs(before) + REAPPEAR_Z
    )
  })
  if (reasons.length === evaluation.reasons.length) return evaluation
  const excessByDimension = new Map<RadarDimension, number>()
  for (const { dimension, zScore } of reasons) {
    const excess = Math.min(Math.abs(zScore), RADAR_Z_CAP) - RADAR_REASON_Z
    excessByDimension.set(
      dimension,
      Math.max(excess, excessByDimension.get(dimension) ?? 0)
    )
  }
  const score = [...excessByDimension.values()].reduce(
    (total, excess) => total + excess * excess,
    0
  )
  return { ...evaluation, reasons, score }
}
