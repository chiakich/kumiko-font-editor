import { activeLayer, type PathData } from '@/domain'
import { readBlockSelection } from '@/features/common/transform/utils/contourBlocks'
import type { HitTestResult } from '@/features/editor/tools/hitTestResult'
import { findHoleOwners } from '@/lib/components/componentAssembly'
import { distance, type Point } from '@/lib/curves/bezier'
import {
  parsePointSelection,
  pointSelectionKey,
} from '@/lib/glyph/glyphSelection'
import type { CanvasController } from '@/sceneView/CanvasController'
import type { SceneModel } from '@/sceneView/SceneView'
import { useStore } from '@/store'

export interface WholeSelection {
  // Outlines along with their holes, in the order of the glyph.
  paths: PathData[]
  pointIndices: number[]
  // No single points of other contours are selected.
  isOnlyWhole: boolean
  areas: Array<{ contour: number; holes: number[] }>
}

const NOTHING: WholeSelection = {
  paths: [],
  pointIndices: [],
  isOnlyWhole: false,
  areas: [],
}

const read = (
  paths: PathData[],
  pointRefs: NonNullable<NonNullable<SceneModel['glyph']>['pointRefs']>,
  selection: ReadonlySet<string>,
  lockedPathIds: ReadonlySet<string> | undefined
): WholeSelection => {
  const { blocks, points } = readBlockSelection(
    paths,
    parsePointSelection(new Set(selection)).flatMap((index) => {
      const ref = pointRefs[index]
      return ref ? [`${ref.pathId}:${ref.nodeId}`] : []
    }),
    lockedPathIds
  )
  if (blocks.length === 0) return NOTHING
  const whole = new Set(blocks.flatMap((block) => block.paths))
  const owners = findHoleOwners(paths.filter(({ closed }) => closed))
  const pointIndices: number[] = []
  const areas: WholeSelection['areas'] = []
  let firstPoint = 0
  paths.forEach((path, contour) => {
    if (whole.has(path)) {
      pointIndices.push(...path.nodes.map((_, index) => firstPoint + index))
      const owner = owners.get(path)
      if (path.closed && !(owner && whole.has(owner))) {
        areas.push({
          contour,
          holes: paths.flatMap((hole, index) =>
            owners.get(hole) === path ? [index] : []
          ),
        })
      }
    }
    firstPoint += path.nodes.length
  })
  return {
    paths: paths.filter((path) => whole.has(path)),
    pointIndices,
    isOnlyWhole: points.length === 0,
    areas,
  }
}

// Null while the canvas shows other points than the store has.
export const readShownPaths = (model: SceneModel): PathData[] | null => {
  const glyph = useStore.getState().fontData?.glyphs[model.glyph?.glyphId ?? '']
  if (!glyph || !model.canEdit) return null
  const { paths } = activeLayer(glyph)
  const refs = model.glyph?.pointRefs ?? []
  let index = 0
  const isSame =
    paths.every(({ id, nodes }) =>
      nodes.every((node) => {
        const ref = refs[index]
        index += 1
        return ref?.pathId === id && ref.nodeId === node.id
      })
    ) && index === refs.length
  return isSame ? paths : null
}

let last: { inputs: unknown[]; result: WholeSelection } | null = null

export const readWholeSelection = (
  model: SceneModel,
  selection: ReadonlySet<string>
): WholeSelection => {
  const glyph = useStore.getState().fontData?.glyphs[model.glyph?.glyphId ?? '']
  if (!glyph || !model.canEdit || selection.size === 0) return NOTHING
  const { paths } = activeLayer(glyph)
  const { pointRefs } = model.glyph!
  // Asked on every move of the pointer.
  const inputs = [paths, pointRefs, selection, model.lockedPathIds]
  if (!last || inputs.some((input, index) => input !== last!.inputs[index])) {
    last = {
      inputs,
      result:
        pointRefs && readShownPaths(model)
          ? read(paths, pointRefs, selection, model.lockedPathIds)
          : NOTHING,
    }
  }
  return last.result
}

const isInSelectedInk = (
  model: SceneModel,
  selection: ReadonlySet<string>,
  { context }: CanvasController,
  { x, y }: Point
) => {
  const path = model.glyph?.glyph.path
  const isIn = (contour: number) =>
    context.isPointInPath(path!.contourToPath2D!(contour), x, y)
  return (
    Boolean(path?.contourToPath2D) &&
    readWholeSelection(model, selection).areas.some(
      ({ contour, holes }) => isIn(contour) && !holes.some(isIn)
    )
  )
}

const OWN_HANDLE_PIXELS = 10

// Whether a drag from here takes the selection along. Handles close by still
// come first, and points of other contours when they are under the pointer.
export const isGrabbingInside = (
  model: SceneModel,
  selection: ReadonlySet<string>,
  canvas: CanvasController,
  point: Point,
  hit: HitTestResult,
  margin: number
) => {
  if (hit.type === 'point' || hit.type === 'handle') {
    const place = model.glyph?.glyph.path.getPoint?.(hit.pointIndex)
    const isOwn = readWholeSelection(model, selection).pointIndices.includes(
      hit.pointIndex
    )
    const reach = isOwn ? OWN_HANDLE_PIXELS : margin / 2
    if (
      selection.has(pointSelectionKey(hit.pointIndex)) ||
      !place ||
      distance(place, point) <= reach / canvas.magnification
    ) {
      return false
    }
  }
  return isInSelectedInk(model, selection, canvas, point)
}

export const withWholeShapes = (
  pointIndices: number[],
  model: SceneModel,
  selection: ReadonlySet<string>
) => [
  ...new Set([
    ...pointIndices,
    ...readWholeSelection(model, selection).pointIndices,
  ]),
]
