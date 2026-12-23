// One stroke in several masters. Their outlines have the same points, or the
// masters could not be interpolated.

import type { PathData, PathNode } from '@/domain'
import { reuseIds, type OutlineKind } from '@/lib/strokes/reshapeStroke'
import { readStroke, withStroke, type Stroke } from '@/lib/strokes/stroke'
import { outlineStrokes } from '@/lib/strokes/strokeOutline'

const areAlike = (one: Stroke, other: Stroke) =>
  one.cut === other.cut &&
  one.isClockwise === other.isClockwise &&
  one.line.length === other.line.length &&
  one.line.every(({ kind }, index) => kind === other.line[index]!.kind)

const segmentOf = (node: PathNode) =>
  node.kind === 'oncurve' ? (node.segmentType ?? 'line') : 'handle'

const haveSamePoints = (one: PathNode[], other: PathNode[]) =>
  one.length === other.length &&
  one.every((node, index) => segmentOf(node) === segmentOf(other[index]!))

export const findTwin = (
  paths: PathData[],
  path: PathData,
  others: PathData[]
): PathData | null => {
  const sameId = others.find(({ id }) => id === path.id)
  if (sameId) return sameId
  const isSameCount = paths.length === others.length
  return (isSameCount && others[paths.indexOf(path)]) || null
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
