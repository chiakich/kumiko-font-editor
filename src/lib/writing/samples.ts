import type { Point } from '@/lib/curves/bezier'

// One place of a pen, mouse or finger while it draws.
export interface PenSample extends Point {
  // 0 to 1, whether or not the device can tell.
  pressure: number
  // In milliseconds.
  time: number
}

interface PointerInput {
  pointerType?: string
  // Left out when the pen is lifted, which always counts as 0.
  pressure?: number
  time?: number
}

const NO_PRESSURE = 0.5

export const readSample = (
  { x, y }: Point,
  { pointerType, pressure, time = 0 }: PointerInput,
  before?: PenSample
): PenSample => ({
  x,
  y,
  // What a finger reports is how much of it lies on the glass.
  pressure:
    pointerType === 'touch'
      ? NO_PRESSURE
      : (pressure ?? before?.pressure ?? NO_PRESSURE),
  time,
})

// What devices send that cannot tell: 0.5 by the standard, or always 0 or 1.
const PLAIN = new Set([0, NO_PRESSURE, 1])
const ENOUGH = 8

// Some browsers call a tablet a mouse, so the values tell more than the type.
// Safari on a Mac does too, but sends the same pressure all along.
export const hasPressure = (samples: PenSample[]) => {
  const values = new Set(samples.map(({ pressure }) => pressure))
  return (
    [...values].some((value) => !PLAIN.has(value)) &&
    (values.size > 1 || samples.length < ENOUGH)
  )
}
