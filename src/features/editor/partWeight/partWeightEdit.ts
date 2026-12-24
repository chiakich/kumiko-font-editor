import type { FontData, GlyphLayerData, PathData } from '@/domain'
import { findSelectedPart } from '@/lib/components/partResize'
import {
  changePartWeight,
  factorOf,
  isTooLarge,
  measurePartWeight,
  type PartWeight,
  type WeightIssue,
  type WeightTarget,
} from '@/lib/components/partWeight/changePartWeight'
import { withHoles } from '@/lib/components/partWeight/holes'
import { pickOutlineKind } from '@/lib/strokes/reshapeStroke'
import { getStroke } from '@/lib/strokes/stroke'
import { weighStrokes } from '@/lib/strokes/weighStrokes'

// The weight went only as far as there was room.
export type PartIssue = WeightIssue | 'limited'

export interface PartSource {
  glyphId: string
  layerId: string
  // All paths of the layer.
  paths: PathData[]
  contours: PathData[]
  strokes: PathData[]
}

export interface PartChange {
  // Null when it was refused.
  changed: PathData[] | null
  issue: PartIssue | null
}

// Null when the selection has only bits of contours.
export const readPart = (
  glyphId: string,
  layer: GlyphLayerData,
  selectedNodeIds: string[]
): PartSource | null => {
  const { paths } = layer
  const plain = paths.filter((path) => !getStroke(path))
  const part = findSelectedPart(plain, selectedNodeIds)
  const touched = new Set(selectedNodeIds.map((key) => key.split(':')[0]))
  const strokes = paths.filter(
    (path) => touched.has(path.id) && getStroke(path)
  )
  if (part.blocker || part.paths.length + strokes.length === 0) return null
  // The hole of a stroke gives it its weight as much as its outside does.
  const whole = withHoles(plain, new Set(part.paths.map(({ id }) => id)))
  return {
    glyphId,
    layerId: layer.id,
    paths,
    contours: plain.filter(({ id }) => whole.has(id)),
    strokes,
  }
}

export const keyOfPart = ({
  glyphId,
  layerId,
  contours,
  strokes,
}: PartSource) =>
  [glyphId, layerId, ...[...contours, ...strokes].map(({ id }) => id)].join()

export const listPart = ({ contours, strokes }: PartSource) => [
  ...contours,
  ...strokes,
]

export const measurePart = (source: PartSource): PartWeight | null =>
  measurePartWeight(listPart(source))

const changeBy = (
  { paths, contours, strokes }: PartSource,
  factor: { x: number; y: number },
  font: FontData | null
): PartChange => {
  const plain =
    contours.length > 0
      ? changePartWeight(contours, factor)
      : { paths: contours, issue: null }
  const drawn =
    strokes.length > 0
      ? weighStrokes(strokes, factor, pickOutlineKind(paths, font))
      : strokes
  if (!drawn || (plain.issue && plain.issue !== 'tight')) {
    return { changed: null, issue: plain.issue ?? 'noRoom' }
  }
  return { changed: [...plain.paths, ...drawn], issue: plain.issue }
}

const missOf = ({ changed }: PartChange, target: WeightTarget) => {
  const weight = changed && measurePartWeight(changed)
  if (!weight) return null
  const offBy = (axis: 'x' | 'y') =>
    target[axis] === undefined ? 0 : target[axis] - weight[axis]
  const [x, y] = [offBy('x'), offBy('y')]
  return { x, y, size: Math.abs(x) + Math.abs(y) }
}

export const changePart = (
  source: PartSource,
  weight: PartWeight,
  target: WeightTarget,
  font: FontData | null
): PartChange => {
  const factor = factorOf(weight, target)
  if (!factor) return { changed: null, issue: null }
  if (isTooLarge(listPart(source))) return { changed: null, issue: 'tooLarge' }
  const change = changeBy(source, factor, font)
  // Rounding both sides of a stroke can take it a unit off.
  const miss = missOf(change, target)
  if (!miss || miss.size < 1) return change
  const again = changeBy(
    source,
    {
      x: factor.x + miss.x / weight.x,
      y: factor.y + miss.y / weight.y,
    },
    font
  )
  const nextMiss = missOf(again, target)
  return nextMiss && nextMiss.size < miss.size ? again : change
}

const SHORTER_STEPS = [0.85, 0.7, 0.55, 0.4, 0.25]

// Goes as far towards a weight as there is room for.
export const approachWeight = (
  source: PartSource,
  weight: PartWeight,
  target: WeightTarget,
  font: FontData | null
): { target: WeightTarget; change: PartChange } => {
  const change = changePart(source, weight, target, font)
  if (change.issue !== 'noRoom') return { target, change }
  for (const share of SHORTER_STEPS) {
    const part = (axis: 'x' | 'y') =>
      target[axis] === undefined
        ? {}
        : {
            [axis]: Math.round(
              weight[axis] + (target[axis] - weight[axis]) * share
            ),
          }
    const shorter = { ...part('x'), ...part('y') }
    const { changed } = changePart(source, weight, shorter, font)
    if (changed) {
      return { target: shorter, change: { changed, issue: 'limited' } }
    }
  }
  return { target, change }
}

const isSamePlace = (left: PathData, right: PathData | undefined) =>
  left.nodes.length === right?.nodes.length &&
  left.nodes.every(
    ({ x, y }, index) =>
      x === right.nodes[index]!.x && y === right.nodes[index]!.y
  )

export const hasMoved = (paths: PathData[], changed: PathData[]) => {
  const byId = new Map(paths.map((path) => [path.id, path]))
  return changed.some((path) => !isSamePlace(path, byId.get(path.id)))
}

export const replaceChanged = (paths: PathData[], changed: PathData[]) => {
  const byId = new Map(changed.map((path) => [path.id, path]))
  return paths.map((path) => byId.get(path.id) ?? path)
}
