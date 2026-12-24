// Locked contours on the canvas, where a point is known by its number.

interface LockModel {
  lockedPathIds?: ReadonlySet<string>
  glyph?: {
    pointRefs?: Array<{ pathId: string }>
    glyph?: { path?: { contourInfo?: Array<{ endPoint: number }> } }
  }
}

export const hasLocks = ({ lockedPathIds }: LockModel) =>
  Boolean(lockedPathIds?.size)

export const isPointLocked = (
  { lockedPathIds, glyph }: LockModel,
  index: number
) => {
  if (!lockedPathIds?.size) return false
  const ref = glyph?.pointRefs?.[index]
  return ref !== undefined && lockedPathIds.has(ref.pathId)
}

export const isContourLocked = (model: LockModel, contourIndex: number) => {
  if (!hasLocks(model)) return false
  const contours = model.glyph?.glyph?.path?.contourInfo
  const before = contourIndex > 0 ? contours?.[contourIndex - 1] : undefined
  return isPointLocked(model, before ? before.endPoint + 1 : 0)
}
