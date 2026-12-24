import type { StrokeWeight } from '@/lib/strokes/strokeDefaults'
import { fitWriting } from '@/lib/writing/fitWriting'
import { inkOfDrawing, inkOfWritten, type Ink } from '@/lib/writing/ink'
import { hasPressure, type PenSample } from '@/lib/writing/samples'
import { listShares } from '@/lib/writing/shares'
import { spreadEvenly } from '@/lib/writing/smooth'

export interface HandwritingOptions {
  weight: StrokeWeight
  // How far a hand shakes, in units.
  shake: number
  // The same width all along.
  isEven: boolean
  // Cut off straight at both ends instead of round.
  isFlat: boolean
}

const spreadSamples = (
  samples: PenSample[],
  { weight, isEven }: HandwritingOptions
) => {
  const isPressed = hasPressure(samples)
  const shares = listShares(
    samples,
    isEven ? 'even' : isPressed ? 'pen' : 'simulated',
    Math.max(weight.x, weight.y)
  )
  const points = spreadEvenly(
    samples.map(({ x, y }, index) => ({ x, y, share: shares[index]! }))
  )
  return { points, isPressed }
}

// Fast enough for every frame while the hand draws.
export const readHandwriting = (
  samples: PenSample[],
  options: HandwritingOptions
): Ink => {
  const { weight, shake, isFlat } = options
  const { points } = spreadSamples(samples, options)
  return inkOfDrawing(points, weight, shake, isFlat)
}

export const finishHandwriting = (
  samples: PenSample[],
  options: HandwritingOptions
): { ink: Ink; hasPressure: boolean } => {
  const { weight, shake, isFlat } = options
  const { points, isPressed } = spreadSamples(samples, options)
  return {
    ink:
      points.length < 2
        ? inkOfDrawing(points, weight, shake, isFlat)
        : inkOfWritten(fitWriting(points, weight, shake), weight, isFlat),
    hasPressure: isPressed,
  }
}
