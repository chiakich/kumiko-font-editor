import {
  startShapeKeeping,
  type OutlineContour,
} from '@/features/editor/shapeKeeping/shapeKeeping'
import { expandPointIndicesForMove } from '@/features/editor/tools/PointerTool/pathEditing'
import { findFollowingCurves } from '@/lib/curves/followMove'
import { pointSelectionKey } from '@/lib/glyph/glyphSelection'
import type { PositionedGlyph } from '@/sceneView/SceneView'

interface TouchedContour extends OutlineContour {
  index: number
  movesWhole: boolean
}

const readTouchedContours = (
  positioned: PositionedGlyph,
  moving: ReadonlySet<number>
) => {
  const { contourInfo = [], getPoint } = positioned.glyph.path
  const contours: TouchedContour[] = []
  if (!getPoint) return contours
  let first = 0
  contourInfo.forEach(({ endPoint, isClosed }, index) => {
    const numbers = Array.from(
      { length: endPoint - first + 1 },
      (_, offset) => first + offset
    )
    const movingCount = numbers.filter((number) => moving.has(number)).length
    if (movingCount > 0) {
      const pathId = positioned.pointRefs?.[first]?.pathId
      contours.push({
        index,
        key: [positioned.glyphId, positioned.layerId, pathId].join('/'),
        first,
        closed: isClosed ?? true,
        movesWhole: movingCount === numbers.length,
        points: numbers.map((number) => {
          const { x, y, type, smooth } = positioned.glyph.path.getPoint!(number)
          return { x, y, isHandle: type !== 'onCurve', smooth }
        }),
      })
    }
    first = endPoint + 1
  })
  return contours
}

export const startDragShaping = (
  positioned: PositionedGlyph | undefined,
  movingIndices: number[],
  selection: ReadonlySet<string>
) => {
  if (!positioned) return null
  const moving = new Set(movingIndices)
  // They are drawn from their centre line.
  const strokes = new Set(
    positioned.strokes?.map(({ contourIndex }) => contourIndex)
  )
  return startShapeKeeping(
    readTouchedContours(positioned, moving).filter(
      ({ index, movesWhole }) => !movesWhole && !strokes.has(index)
    ),
    (index) => moving.has(index),
    (index) => selection.has(pointSelectionKey(index))
  )
}

export const isStrokeEndSelection = (
  positioned: PositionedGlyph | undefined,
  indices: number[]
) => {
  if (!positioned || indices.length === 0) return false
  const moving = new Set(
    expandPointIndicesForMove(positioned.glyph.path, indices)
  )
  const contours = readTouchedContours(positioned, moving)
  return (
    contours.length > 0 &&
    contours.every(
      (contour) =>
        !contour.movesWhole &&
        findFollowingCurves(contour, (index) =>
          moving.has(contour.first + index)
        ).isStrokeEnd
    )
  )
}
