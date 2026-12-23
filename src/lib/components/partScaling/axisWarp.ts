import {
  type Span,
  EPSILON,
  AXIS_ALIGNED,
} from '@/lib/components/partScaling/outline'

const COVERAGE_STEPS = 400

// Counters give way first; past this share of a plain scale the strokes do.
const MIN_COUNTER_SLOPE = 0.4

interface AxisWarp {
  at: (value: number) => number
  // Below one when the strokes had to get thinner to leave counters open.
  stemShare: number
}

// Keeps the slope at one across strokes and spreads the rest over counters. It
// only ever stretches, so it cannot make outlines cross.
export const buildAxisWarp = (
  axis: 'x' | 'y',
  stemSpans: Span[],
  source: { min: number; max: number },
  target: { min: number; max: number },
  stemFactor: number,
  stemSize: number
): AxisWarp => {
  const size = source.max - source.min
  const step = size / COVERAGE_STEPS
  const coverage = new Float64Array(COVERAGE_STEPS)
  for (const { edge, start, end } of stemSpans) {
    if (Math.abs(edge.normal[axis]) < AXIS_ALIGNED) {
      continue
    }
    const from = (Math.min(start[axis], end[axis]) - source.min) / step
    const to = (Math.max(start[axis], end[axis]) - source.min) / step
    for (
      let index = Math.max(0, Math.round(from));
      index < Math.min(COVERAGE_STEPS, Math.round(to));
      index += 1
    ) {
      // Both faces of a stroke count.
      coverage[index]! += edge.length / 2
    }
  }
  const shares = Array.from(coverage, (length) =>
    Math.min(1, Math.max(0, length / stemSize - 0.5))
  )
  const stemUnits = shares.reduce((sum, share) => sum + share * step, 0)
  const counterUnits = Math.max(EPSILON, size - stemUnits)
  const targetSize = target.max - target.min
  const minSlope = (MIN_COUNTER_SLOPE * targetSize) / size
  let slope = (targetSize - stemUnits * stemFactor) / counterUnits
  let stemShare = 1
  if (slope < minSlope && stemUnits > EPSILON) {
    slope = minSlope
    stemShare = (targetSize - slope * counterUnits) / (stemUnits * stemFactor)
  }
  const positions = [target.min]
  for (const share of shares) {
    positions.push(
      positions.at(-1)! +
        step * (slope + share * (stemFactor * stemShare - slope))
    )
  }
  return {
    stemShare,
    at: (value) => {
      const place = Math.min(
        COVERAGE_STEPS,
        Math.max(0, (value - source.min) / step)
      )
      const index = Math.min(COVERAGE_STEPS - 1, Math.floor(place))
      const from = positions[index]!
      // Handles may lie outside the drawn bounds.
      const outside = value - source.min - place * step
      return (
        from +
        (positions[index + 1]! - from) * (place - index) +
        outside * slope
      )
    },
  }
}
