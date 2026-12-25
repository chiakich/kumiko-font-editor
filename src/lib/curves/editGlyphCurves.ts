import type { GlyphData, GlyphLayerData, PathData } from '@/domain'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import { addExtremes } from '@/lib/curves/addExtremes'
import { balanceContour } from '@/lib/curves/balanceHandles'
import { cleanContours } from '@/lib/curves/cleanContour'
import {
  nextKnot,
  readContour,
  writeContour,
  type Contour,
} from '@/lib/curves/contour'

export type CurveCommand = 'extremes' | 'clean' | 'balance'

// As the store has it: keys of nodes, or one segment.
export interface CurveSelection {
  nodeIds: string[]
  segment: { pathId: string; startNodeId: string; endNodeId: string } | null
  // Contours to leave alone, also when nothing is selected.
  lockedPathIds?: ReadonlySet<string>
}

export interface CurveCounts {
  // Points on the curve that were added, or handle pairs that were balanced.
  changed: number
  // Points that are gone, with their handles.
  removed: number
  smoothed: number
  // Other masters and intermediate layers that got the same change.
  otherLayers: number
}

export interface GlyphCurveEdit extends CurveCounts {
  paths: Record<string, PathData[]>
}

// The same points must change in every master that this layer fits, or they
// would no longer interpolate. Layers that do not fit now lose nothing.
export const listFittingLayers = (glyph: GlyphData, layer: GlyphLayerData) =>
  layer.type === 'backup'
    ? []
    : Object.values(glyph.layers ?? {}).filter(
        (other) =>
          other.id !== layer.id &&
          other.type !== 'backup' &&
          haveCompatiblePaths(layer, other)
      )

export const listSelectedSegments = (
  contour: Contour,
  { nodeIds, segment }: CurveSelection
): Set<number> => {
  const { path, segments } = contour
  const nodesOf = (index: number) => [
    contour.knots[index]!,
    ...segments[index]!.handles,
    nextKnot(contour, index),
  ]
  const pick = (test: (index: number) => boolean) =>
    new Set(segments.flatMap((_, index) => (test(index) ? [index] : [])))
  if (segment) {
    return segment.pathId === path.id
      ? pick((index) => {
          const ids = nodesOf(index).map(({ id }) => id)
          return (
            ids.slice(0, -1).includes(segment.startNodeId) &&
            ids.slice(1).includes(segment.endNodeId)
          )
        })
      : new Set()
  }
  const selected = new Set(nodeIds)
  const isSelected = ({ id }: { id: string }) =>
    selected.has(`${path.id}:${id}`)
  const whole = pick((index) => {
    const [start, ...rest] = nodesOf(index)
    const end = rest.pop()!
    return rest.some(isSelected) || (isSelected(start!) && isSelected(end))
  })
  // A point alone stands for the curves on both sides.
  return whole.size > 0
    ? whole
    : pick((index) => nodesOf(index).some(isSelected))
}

const listSelectedKnots = (
  { path, knots, segments }: Contour,
  { nodeIds, segment }: CurveSelection,
  included: Set<number>
) => {
  if (!segment) {
    return new Set(
      knots.flatMap(({ id }) =>
        nodeIds.includes(`${path.id}:${id}`) ? id : []
      )
    )
  }
  return new Set(
    segments.flatMap((_, index) =>
      included.has(index)
        ? [knots[index]!.id, knots[(index + 1) % knots.length]!.id]
        : []
    )
  )
}

export const isPathSelected = (
  path: PathData,
  { nodeIds, segment }: CurveSelection
) =>
  segment?.pathId === path.id ||
  nodeIds.some((key) => key.startsWith(`${path.id}:`))

export const hasCurveSelection = ({ nodeIds, segment }: CurveSelection) =>
  nodeIds.length > 0 || segment !== null

// Undo and other edits leave keys of points that are gone.
export const keepExisting = (
  { nodeIds, segment }: CurveSelection,
  paths: PathData[]
): CurveSelection => {
  if (nodeIds.length === 0 && !segment) return { nodeIds, segment }
  const keys = new Set(
    paths.flatMap(({ id, nodes }) => nodes.map((node) => `${id}:${node.id}`))
  )
  return {
    nodeIds: nodeIds.filter((key) => keys.has(key)),
    segment:
      segment &&
      keys.has(`${segment.pathId}:${segment.startNodeId}`) &&
      keys.has(`${segment.pathId}:${segment.endNodeId}`)
        ? segment
        : null,
  }
}

export const editGlyphCurves = (
  glyph: GlyphData,
  layer: GlyphLayerData,
  command: CurveCommand,
  selection: CurveSelection | null = null,
  isForAllMasters = true
): GlyphCurveEdit | null => {
  const present = selection && keepExisting(selection, layer.paths)
  const scope = present && hasCurveSelection(present) ? present : null
  const others =
    command === 'balance' || !isForAllMasters
      ? []
      : listFittingLayers(glyph, layer)
  const layers = [layer, ...others]
  const edited = layers.map(({ paths }) => paths)
  let isEdited = false
  const counts = { changed: 0, removed: 0, smoothed: 0 }
  layer.paths.forEach((path, index) => {
    if (selection?.lockedPathIds?.has(path.id)) return
    if (scope && !isPathSelected(path, scope)) return
    const contours = layers.flatMap(
      ({ paths }) => readContour(paths[index]!) ?? []
    )
    const [first] = contours
    if (contours.length < layers.length || !first?.segments.length) return
    const included = scope ? listSelectedSegments(first, scope) : null
    const isIncluded = (segment: number) => included?.has(segment) ?? true
    let results: Contour[] | null = null
    if (command === 'extremes') {
      const extremes = addExtremes(contours, isIncluded)
      if (extremes) {
        counts.changed += extremes.added
        results = extremes.contours
      }
    } else if (command === 'balance') {
      const { contour, count } = balanceContour(first, isIncluded)
      counts.changed += count
      results = count > 0 ? [contour] : null
    } else {
      const { contours: cleaned, smoothed } = cleanContours(
        contours,
        scope &&
          included && {
            knotIds: listSelectedKnots(first, scope, included),
            startIds: new Set(
              [...included].map((segment) => first.knots[segment]!.id)
            ),
          }
      )
      const sizeOf = ({ knots, segments }: Contour) =>
        segments.reduce((sum, { handles }) => sum + handles.length, 0) +
        knots.length
      const removed = sizeOf(first) - sizeOf(cleaned[0]!)
      counts.removed += removed
      counts.smoothed += smoothed
      results = removed > 0 || smoothed > 0 ? cleaned : null
    }
    if (!results) return
    isEdited = true
    results.forEach((contour, master) => {
      edited[master] = edited[master]!.with(index, writeContour(contour))
    })
  })
  if (!isEdited) return null
  return {
    ...counts,
    otherLayers: others.length,
    paths: Object.fromEntries(
      layers.map(({ id }, master) => [id, edited[master]!])
    ),
  }
}
