import type { PathData, StrokeNode } from '@/domain'
import type { Point } from '@/lib/curves/bezier'
import { drawStroke, type OutlineKind } from '@/lib/strokes/reshapeStroke'
import { readStroke, type Stroke } from '@/lib/strokes/stroke'
import { scaleWeight } from '@/lib/strokes/strokeDefaults'
import { mapLine, measureLineBox } from '@/lib/strokes/strokeLine'
import { readOutline } from '@/lib/components/partScaling/outline'

const ROUNDS = 3

type Range = readonly [number, number]

const rangeOf = (ranges: Range[]): Range => [
  Math.min(...ranges.map(([low]) => low)),
  Math.max(...ranges.map(([, high]) => high)),
]

// Moves the ends of a range by as much as the outline is off.
const correct = (line: Range, now: Range, wanted: Range, weight: number) => {
  const size = line[1] - line[0]
  // A stroke on its own gets its weight on both sides.
  if (size <= weight) return (value: number) => value
  const low = line[0] + wanted[0] - now[0]
  const high = line[1] + wanted[1] - now[1]
  return (value: number) => low + ((value - line[0]) * (high - low)) / size
}

// Each stroke gets another weight by its own, and together they fill the same
// box as before. Null when one of them cannot be drawn.
export const weighStrokes = (
  paths: PathData[],
  factor: Point,
  kind: OutlineKind
): PathData[] | null => {
  const boxOf = (drawn: PathData[]) => {
    const { bounds } = readOutline(drawn)
    return {
      x: [bounds.xMin, bounds.xMax] as Range,
      y: [bounds.yMin, bounds.yMax] as Range,
    }
  }
  const strokes = paths.map(readStroke)
  if (strokes.some((stroke) => !stroke)) return null
  let next = (strokes as Stroke[]).map((stroke) => ({
    ...stroke,
    weight: scaleWeight(stroke.weight, factor),
  }))
  const draw = () => {
    const drawn = next.flatMap(
      (stroke, index) => drawStroke(paths[index]!, stroke, kind) ?? []
    )
    return drawn.length === paths.length ? drawn : null
  }
  const wanted = boxOf(paths)
  for (let round = 0; round < ROUNDS; round += 1) {
    const drawn = draw()
    if (!drawn) return null
    const now = boxOf(drawn)
    const boxes = next.map(({ line }) => measureLineBox(line))
    const moveAxis = (axis: 'x' | 'y') =>
      correct(
        rangeOf(boxes.map((box) => box[axis])),
        now[axis],
        wanted[axis],
        Math.max(...next.map(({ weight }) => weight[axis]))
      )
    const [toX, toY] = [moveAxis('x'), moveAxis('y')]
    const move = (line: StrokeNode[]) =>
      mapLine(line, ({ x, y }) => ({ x: toX(x), y: toY(y) }))
    next = next.map((stroke) => ({ ...stroke, line: move(stroke.line) }))
  }
  return draw()
}
