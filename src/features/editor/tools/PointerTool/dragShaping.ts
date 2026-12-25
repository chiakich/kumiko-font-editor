import { generateId, type PathData } from '@/domain'
import {
  startShapeKeeping,
  type OutlineContour,
} from '@/features/editor/shapeKeeping/shapeKeeping'
import { expandPointIndicesForMove } from '@/features/editor/tools/PointerTool/pathEditing'
import type { OutlinePoint } from '@/lib/curves/followMove'
import { pointSelectionKey } from '@/lib/glyph/glyphSelection'
import type { PositionedGlyph } from '@/sceneView/SceneView'

const listContours = ({ glyph: { path } }: PositionedGlyph) => {
  let next = 0
  return (path.contourInfo ?? []).map(({ endPoint, isClosed }) => {
    const first = next
    next = endPoint + 1
    return { first, count: next - first, closed: isClosed ?? true }
  })
}

const listPoints = (
  { glyph: { path } }: PositionedGlyph,
  { first, count }: { first: number; count: number }
): OutlinePoint[] =>
  Array.from({ length: count }, (_, offset) => {
    const { x, y, type, smooth } = path.getPoint!(first + offset)
    return {
      x,
      y,
      isHandle: type !== 'onCurve',
      isQuadratic: type === 'offCurveQuad',
      smooth,
    }
  })

// Only good for its shape.
const toPath = (points: OutlinePoint[]): PathData => ({
  id: generateId('path'),
  closed: true,
  nodes: points.map(({ x, y, isHandle }, index) => {
    const id = String(index)
    return isHandle
      ? { id, x, y, kind: 'offcurve' }
      : {
          id,
          x,
          y,
          kind: 'oncurve',
          segmentType: points.at(index - 1)!.isQuadratic
            ? 'quadratic'
            : 'cubic',
        }
  }),
})

export const startDragShaping = (
  positioned: PositionedGlyph | undefined,
  movingIndices: number[],
  selection: ReadonlySet<string>
) => {
  if (!positioned?.glyph.path.getPoint) return null
  const moving = new Set(movingIndices)
  // They are drawn from their centre line.
  const strokes = new Set(
    positioned.strokes?.map(({ contourIndex }) => contourIndex)
  )
  const all = listContours(positioned)
  const contours = all.flatMap((contour, pathIndex): OutlineContour[] => {
    const { first, count, closed } = contour
    let movingCount = 0
    for (let index = first; index < first + count; index += 1) {
      if (moving.has(index)) movingCount += 1
    }
    if (movingCount === 0 || movingCount === count || strokes.has(pathIndex)) {
      return []
    }
    const pathId = positioned.pointRefs?.[first]?.pathId
    return [
      {
        key: [positioned.glyphId, positioned.layerId, pathId].join('/'),
        pathIndex,
        first,
        closed,
        points: listPoints(positioned, contour),
      },
    ]
  })
  return startShapeKeeping({
    contours,
    listPaths: () =>
      all.map((contour) => toPath(listPoints(positioned, contour))),
    isMoving: (index) => moving.has(index),
    isChosen: (index) => selection.has(pointSelectionKey(index)),
  })
}

export const isStrokeEndSelection = (
  positioned: PositionedGlyph | undefined,
  indices: number[]
) => {
  if (!positioned?.glyph.path.getPoint) return false
  const moving = expandPointIndicesForMove(positioned.glyph.path, indices)
  const keeping = startDragShaping(
    positioned,
    moving,
    new Set(indices.map(pointSelectionKey))
  )
  return keeping?.isOnlyEnds ?? false
}
