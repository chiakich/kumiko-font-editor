import type { FontData, GlyphLayerData, PathData } from '@/domain'
import { findSelectedPart } from '@/lib/components/partResize'
import {
  changePartWeight,
  factorOf,
  type WeightTarget,
} from '@/lib/components/partWeight/changePartWeight'
import {
  isRefused,
  type WeightIssue,
} from '@/lib/components/partWeight/inspectWeight'
import {
  isTooLarge,
  measurePartWeight,
  type PartWeight,
} from '@/lib/components/partWeight/readWeight'
import { withHoles } from '@/lib/components/partWeight/holes'
import { pickOutlineKind } from '@/lib/strokes/reshapeStroke'
import { getStroke } from '@/lib/strokes/stroke'
import { weighStrokes } from '@/lib/strokes/weighStrokes'

// The weight went only as far as there was room, or no stroke can have it.
export type PartIssue = WeightIssue | 'limited' | 'tooThin'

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

const NO_IDS: ReadonlySet<string> = new Set()

// Null when the selection has only bits of contours. Shapes with a locked
// contour are left out.
export const readPart = (
  glyphId: string,
  layer: GlyphLayerData,
  chosenNodeIds: string[],
  lockedPathIds = NO_IDS
): PartSource | null => {
  const { paths } = layer
  const selectedNodeIds = chosenNodeIds.filter(
    (key) => !lockedPathIds.has(key.split(':')[0]!)
  )
  const plain = paths.filter((path) => !getStroke(path))
  const part = findSelectedPart(plain, selectedNodeIds)
  const touched = new Set(selectedNodeIds.map((key) => key.split(':')[0]))
  const strokes = paths.filter(
    (path) => touched.has(path.id) && getStroke(path)
  )
  if (part.blocker || part.paths.length + strokes.length === 0) return null
  // The hole of a stroke gives it its weight as much as its outside does.
  const whole = withHoles(plain, new Set(part.paths.map(({ id }) => id)))
  const lockedShapes = withHoles(
    plain,
    new Set([...whole].filter((id) => lockedPathIds.has(id)))
  )
  const contours = plain.filter(
    ({ id }) => whole.has(id) && !lockedShapes.has(id)
  )
  if (contours.length + strokes.length === 0) return null
  return {
    glyphId,
    layerId: layer.id,
    paths,
    contours,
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

// Relative to its first point, as a part weighs the same wherever it is.
const keyOfShape = (paths: PathData[]) => {
  const { x: left = 0, y: low = 0 } = paths[0]?.nodes[0] ?? {}
  return JSON.stringify(
    paths.map(({ closed, nodes }) => [
      closed,
      nodes.map((node) => [
        node.kind === 'oncurve' ? node.segmentType : node.kind,
        node.x - left,
        node.y - low,
      ]),
    ])
  )
}

const MOST_KEPT = 4
const kept = new Map<string, PartWeight | null>()

// Takes long for many nodes, and is asked for with every step of an arrow key.
export const measureWeight = (paths: PathData[]): PartWeight | null => {
  const key = keyOfShape(paths)
  const known = kept.get(key)
  if (known !== undefined) return known
  const weight = measurePartWeight(paths)
  kept.set(key, weight)
  if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!)
  return weight
}

export const measurePart = (source: PartSource): PartWeight | null =>
  measureWeight(listPart(source))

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
  if (!drawn || isRefused(plain.issue)) {
    return { changed: null, issue: plain.issue ?? 'noRoom' }
  }
  return { changed: [...plain.paths, ...drawn], issue: plain.issue }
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
  try {
    return changeBy(source, factor, font)
  } catch (error) {
    // What was shown before must not stay as if it were this weight.
    console.error(error)
    return { changed: null, issue: 'distorted' }
  }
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
  if (change.changed || change.issue === 'tooLarge') return { target, change }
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
