import type { PathData, PathStroke, StrokeCut, StrokeNode } from '@/domain'
import { measureStemWidths } from '@/lib/components/partScaling/stems'
import { listPointIndices, listSegments } from '@/lib/strokes/strokeLine'
import { getStroke, type Stroke } from '@/lib/strokes/stroke'

export type StrokeWeight = PathStroke['weight']

// How much heavier one is than another, where both are known.
export const compareWeights = (
  own: StrokeWeight | undefined,
  other: StrokeWeight | undefined
): StrokeWeight =>
  own && other ? { x: other.x / own.x, y: other.y / own.y } : { x: 1, y: 1 }

export const scaleWeight = (
  weight: StrokeWeight,
  ratio: StrokeWeight
): StrokeWeight => ({
  x: Math.max(1, Math.round(weight.x * ratio.x)),
  y: Math.max(1, Math.round(weight.y * ratio.y)),
})

const FALLBACK: StrokeWeight = { x: 0.075, y: 0.065 }

const roundWeight = ({ x, y }: StrokeWeight): StrokeWeight => ({
  x: Math.max(2, Math.round(x)),
  y: Math.max(2, Math.round(y)),
})

// Outlines of a character can be too few or too odd to tell its weight.
const isLikely = (own: StrokeWeight, font: StrokeWeight) =>
  [own.x / font.x, own.y / font.y].every((ratio) => ratio > 0.6 && ratio < 1.6)

export const suggestWeight = (
  paths: PathData[],
  unitsPerEm: number,
  font: StrokeWeight | null
): StrokeWeight => {
  const last = paths.map(getStroke).findLast((stroke) => stroke !== null)
  if (last) return last.weight
  const own = measureStemWidths(paths)
  if (own && font && isLikely(own, font)) return roundWeight(own)
  return roundWeight(
    font ?? own ?? { x: FALLBACK.x * unitsPerEm, y: FALLBACK.y * unitsPerEm }
  )
}

const HAS_CONTRAST = 1.8
const SLANT = 0.3

// In a font with thin level strokes, slanted ones end in a point.
export const suggestEnds = (
  line: StrokeNode[],
  weight: StrokeWeight
): Pick<PathStroke, 'startWeight' | 'endWeight'> => {
  const [from, to] = [line[0]!, line.at(-1)!]
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  const right = (to.x - from.x) / length
  const up = (to.y - from.y) / length
  const isSlanted =
    listSegments(line).length === 1 &&
    Math.abs(right) >= SLANT &&
    Math.abs(up) >= SLANT
  if (!isSlanted || weight.x / weight.y < HAS_CONTRAST) {
    return { startWeight: 100, endWeight: 100 }
  }
  return up < 0 && right > 0
    ? { startWeight: 20, endWeight: 100 }
    : { startWeight: 100, endWeight: 10 }
}

export const createStroke = (
  line: StrokeNode[],
  weight: StrokeWeight,
  cut: StrokeCut
): Stroke => ({ line, weight, cut, ...suggestEnds(line, weight) })

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!

// The usual weight of the characters of a font.
export const averageWeights = (weights: StrokeWeight[]): StrokeWeight | null =>
  weights.length === 0
    ? null
    : {
        x: median(weights.map(({ x }) => x)),
        y: median(weights.map(({ y }) => y)),
      }

export const countLinePoints = (line: StrokeNode[]) =>
  listPointIndices(line).length

export const lengthenStroke = (stroke: Stroke, node: StrokeNode): Stroke => {
  const { startWeight, endWeight, weight } = stroke
  const line = [...stroke.line, node]
  const before = suggestEnds(stroke.line, weight)
  const isUntouched =
    before.startWeight === startWeight && before.endWeight === endWeight
  return { ...stroke, line, ...(isUntouched && suggestEnds(line, weight)) }
}
