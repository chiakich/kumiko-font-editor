import type { SceneController } from '@/features/editor/tools'

// The contour that a press at this place on the page would mean.
export const findContourAt = (
  controller: SceneController,
  place: { pageX: number; pageY: number }
): string | null => {
  const { glyph } = controller.sceneModel
  if (!glyph) return null
  const point = controller.localPoint(place)
  const hit = controller.hitTestAtPoint(
    { x: point.x - glyph.x, y: point.y - glyph.y },
    controller.mouseClickMargin
  )
  const contour =
    'pathHit' in hit
      ? hit.pathHit.segment.contourIndex
      : 'contourIndex' in hit
        ? hit.contourIndex
        : undefined
  const index =
    'pointIndex' in hit
      ? hit.pointIndex
      : contour === undefined
        ? undefined
        : glyph.glyph.path.contourInfo?.[contour]?.endPoint
  return index === undefined ? null : (glyph.pointRefs?.[index]?.pathId ?? null)
}
