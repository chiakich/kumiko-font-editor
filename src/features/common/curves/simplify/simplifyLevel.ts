import {
  LEAST_TOLERANCE,
  MOST_TOLERANCE,
  USUAL_TOLERANCE,
} from '@/lib/curves/simplify/simplifyGlyph'

export const MOST_LEVEL = 100

const RANGE = Math.log(MOST_TOLERANCE / LEAST_TOLERANCE)

// Each step of the slider makes as much of a difference as the next one.
export const toTolerance = (level: number) =>
  LEAST_TOLERANCE * Math.exp((RANGE * level) / MOST_LEVEL)

export const USUAL_LEVEL = Math.round(
  (MOST_LEVEL * Math.log(USUAL_TOLERANCE / LEAST_TOLERANCE)) / RANGE
)
