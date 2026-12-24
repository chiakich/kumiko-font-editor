import { distance } from '@/lib/curves/bezier'
import type { StrokeWeight } from '@/lib/strokes/strokeDefaults'
import { fitLine } from '@/lib/writing/fitLine'
import type { Written } from '@/lib/writing/ink'
import { smoothShares, type DrawnPoint } from '@/lib/writing/smooth'
import { pickWidths } from '@/lib/writing/widths'

// In units, for either side of the stroke.
const WIDTH_ERROR = 2

// Turns what a hand drew into a line with few points and a few widths.
export const fitWriting = (
  points: DrawnPoint[],
  weight: StrokeWeight,
  shake: number
): Written => {
  const thickness = Math.max(weight.x, weight.y)
  const shares = smoothShares(points, Math.max(shake, thickness * 0.12))
  const lengths = [0]
  for (let index = 1; index < points.length; index += 1) {
    lengths.push(
      lengths[index - 1]! + distance(points[index - 1]!, points[index]!)
    )
  }
  const total = lengths.at(-1) || 1
  return {
    line: fitLine(points, shake),
    widths: pickWidths(
      shares.map((share, index) => ({ at: lengths[index]! / total, share })),
      (WIDTH_ERROR * 2) / thickness
    ),
  }
}
