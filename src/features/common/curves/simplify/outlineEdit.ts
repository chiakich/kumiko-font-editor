import type { GlyphData, PathData } from '@/domain'
import type { OutlineEdit } from '@/store/types'

export const toOutlineEdit = (
  glyph: GlyphData,
  paths: Record<string, PathData[]>
): OutlineEdit => ({
  glyphId: glyph.id,
  layers: Object.fromEntries(
    Object.entries(paths).map(([id, to]) => [
      id,
      { from: glyph.layers![id]!.paths, to },
    ])
  ),
})
