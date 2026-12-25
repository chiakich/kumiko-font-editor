// One stroke in several masters. Their outlines have the same points, or the
// masters could not be interpolated.

import type { PathData, PathNode } from '@/domain'
import { deviationBetween } from '@/lib/curves/bezier'
import { flattenContour } from '@/lib/qualityCheck/polygonGeometry'
import { reuseIds, type OutlineKind } from '@/lib/strokes/reshapeStroke'
import { readStroke, withStroke, type Stroke } from '@/lib/strokes/stroke'
import { outlineStrokes } from '@/lib/strokes/strokeOutline'

export const areAlike = (one: Stroke, other: Stroke) =>
  one.cut === other.cut &&
  one.isClockwise === other.isClockwise &&
  one.line.length === other.line.length &&
  one.line.every(({ kind }, index) => kind === other.line[index]!.kind)

const segmentOf = (node: PathNode) =>
  node.kind === 'oncurve' ? (node.segmentType ?? 'line') : 'handle'

const haveSamePoints = (one: PathNode[], other: PathNode[]) =>
  one.length === other.length &&
  one.every((node, index) => segmentOf(node) === segmentOf(other[index]!))

const VISIBLE_MOVE = 5

// Points that were only added leave the outline where it was.
export const looksOther = (one: PathData, other: PathData) => {
  const [from, to] = [one, other].map(({ nodes }) => {
    const points = flattenContour(nodes)
    return [...points, points[0]!]
  })
  return deviationBetween(from!, to!) > VISIBLE_MOVE
}

// Gives them all the points that any of them needs. Tells only which of them
// have to be replaced, and leaves alone those that are too different.
export const drawAlike = (
  path: PathData,
  others: PathData[],
  kind: OutlineKind
): Map<PathData, PathData> => {
  const changes = new Map<PathData, PathData>()
  const stroke = readStroke(path)
  if (!stroke) return changes
  const twins = others.flatMap((other) => {
    const own = readStroke(other)
    return own &&
      areAlike(stroke, own) &&
      outlineStrokes([stroke, own], { kind })
      ? [{ path: other, stroke: own }]
      : []
  })
  if (twins.length === 0) return changes
  const all = [{ path, stroke }, ...twins]
  const outlines = outlineStrokes(
    all.map((one) => one.stroke),
    { kind }
  )
  outlines?.forEach((nodes, index) => {
    const one = all[index]!
    if (!haveSamePoints(one.path.nodes, nodes)) {
      changes.set(
        one.path,
        withStroke(one.path, reuseIds(nodes, one.path.nodes), one.stroke)
      )
    }
  })
  return changes
}
