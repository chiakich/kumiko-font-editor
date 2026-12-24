import { create } from 'zustand'

export type LayerLocks = Record<string, readonly string[]>

interface GlyphLocks {
  // The ids of contours, by layer.
  layers: LayerLocks
  // Locked all at once by "edit only this", which the same key takes back.
  isIsolated: boolean
}

interface ContourLocks {
  // Loading a project can give the same id to another contour.
  loadKey: string
  glyphs: Record<string, GlyphLocks>
}

// Never part of the font: a lock only helps the one who is drawing.
export const useContourLocks = create<ContourLocks>(() => ({
  loadKey: '',
  glyphs: {},
}))

export const readLoadKey = ({
  projectId,
  projectLoadCount,
}: {
  projectId: string | null
  projectLoadCount: number
}) => `${projectId}:${projectLoadCount}`

const NONE: LayerLocks = {}

export const pickLayerLocks = (
  { loadKey, glyphs }: ContourLocks,
  project: Parameters<typeof readLoadKey>[0],
  glyphId: string
): LayerLocks =>
  loadKey === readLoadKey(project) ? (glyphs[glyphId]?.layers ?? NONE) : NONE

// For glyphs that come anew from outside, where an id may mean another contour.
export const forgetContourLocks = (glyphIds: string[]) => {
  const { glyphs } = useContourLocks.getState()
  if (!glyphIds.some((id) => glyphs[id])) return
  const kept = { ...glyphs }
  glyphIds.forEach((id) => delete kept[id])
  useContourLocks.setState({ glyphs: kept })
}
