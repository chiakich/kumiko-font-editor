import {
  LEAST_TOLERANCE,
  MOST_TOLERANCE,
  USUAL_TOLERANCE,
  type SimplifiedGlyph,
} from '@/lib/curves/simplify/simplifyGlyph'

export const MOST_LEVEL = 100

// Below this, even the simplest outline is not worth a look.
export const LEAST_GAIN = 0.1
// Nobody looks at each one of many glyphs, so that good ones have to stay.
export const LEAST_BATCH_GAIN = 0.3

export const isWorthIt = (
  result: SimplifiedGlyph | null,
  leastGain: number
): result is SimplifiedGlyph =>
  result !== null && result.before - result.after >= result.before * leastGain

const RANGE = Math.log(MOST_TOLERANCE / LEAST_TOLERANCE)

// Each step of the slider makes as much of a difference as the next one.
export const toTolerance = (level: number) =>
  LEAST_TOLERANCE * Math.exp((RANGE * level) / MOST_LEVEL)

export const USUAL_LEVEL = Math.round(
  (MOST_LEVEL * Math.log(USUAL_TOLERANCE / LEAST_TOLERANCE)) / RANGE
)
