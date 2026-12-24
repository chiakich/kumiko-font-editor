import { activeLayer, type GlyphData } from '@/domain'
import {
  getLockedPathIds,
  listSelectedPathIds,
  listTouchedShapes,
  setLockedPathIds,
  unlockAll,
} from '@/features/editor/locks/contourLocks'
import { finishDrawing } from '@/features/editor/strokes/strokeState'
import { useStore } from '@/store'

// Everything but the selection, or null when that locks nothing more.
export const planIsolation = (
  glyph: GlyphData,
  selectedPathIds: string[]
): ReadonlySet<string> | null => {
  const { paths } = activeLayer(glyph)
  const locked = getLockedPathIds(glyph)
  const open = paths.filter(({ id }) => !locked.has(id))
  const kept = listTouchedShapes(open, selectedPathIds)
  return kept.size > 0 && open.some(({ id }) => !kept.has(id))
    ? new Set(paths.flatMap(({ id }) => (kept.has(id) ? [] : [id])))
    : null
}

const readGlyph = (glyphId: string) =>
  useStore.getState().fontData?.glyphs[glyphId]

const change = (glyph: GlyphData, pathIds: ReadonlySet<string>) => {
  finishDrawing()
  setLockedPathIds(glyph, pathIds)
}

export const editOnlySelection = (glyphId: string) => {
  const glyph = readGlyph(glyphId)
  const locked =
    glyph && planIsolation(glyph, listSelectedPathIds(useStore.getState()))
  if (glyph && locked) change(glyph, locked)
  return Boolean(locked)
}

// The same key goes there and back.
export const toggleIsolation = (glyphId: string) => {
  if (!editOnlySelection(glyphId)) unlockAll(glyphId)
}

export const lockSelection = (glyphId: string) => {
  const glyph = readGlyph(glyphId)
  const selected = listSelectedPathIds(useStore.getState())
  if (!glyph || selected.length === 0) return
  const { paths } = activeLayer(glyph)
  change(
    glyph,
    new Set([...getLockedPathIds(glyph), ...listTouchedShapes(paths, selected)])
  )
}

export const unlockShape = (glyphId: string, pathId: string) => {
  const glyph = readGlyph(glyphId)
  if (!glyph) return
  const opened = listTouchedShapes(activeLayer(glyph).paths, [pathId])
  setLockedPathIds(
    glyph,
    new Set([...getLockedPathIds(glyph)].filter((id) => !opened.has(id)))
  )
}
