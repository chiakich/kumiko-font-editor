import type { FontData } from '@/domain'
import { getBatchLayer } from '@/font/designspaceLocation'
import type { CornerCounts } from '@/features/common/corners/cornerMessages'
import {
  readSourceCorners,
  roundSource,
  toOutlineEdit,
  type RoundingWish,
} from '@/features/common/corners/cornerRounding'
import { yieldToPage } from '@/lib/yieldToPage'
import type { OutlineEdit } from '@/store/types'

const SLICE_MS = 40

interface RoundGlyphsOptions extends Omit<RoundingWish, 'outlineType'> {
  masterId: string | null
  limit: number
}

export const roundGlyphs = async (
  fontData: FontData,
  glyphIds: string[],
  { masterId, limit, ...wish }: RoundGlyphsOptions
) => {
  const counts: CornerCounts = {
    corners: 0,
    joined: 0,
    tight: 0,
    skipped: 0,
    otherLayers: 0,
  }
  const edits: OutlineEdit[] = []
  let failed = 0
  let since = performance.now()
  for (const glyphId of new Set(glyphIds)) {
    const glyph = fontData.glyphs[glyphId]
    const layer = getBatchLayer(glyph, masterId)
    if (!glyph || !layer) continue
    try {
      const source = { glyph, layer, selection: null }
      const result = roundSource(
        source,
        readSourceCorners(source, limit, fontData.unitsPerEm),
        { ...wish, outlineType: fontData.settings?.outlineType }
      )
      const edit = toOutlineEdit(result, glyph)
      counts.corners += result.edit.corners
      counts.joined += result.edit.joined
      counts.tight += result.edit.tight
      counts.skipped += result.edit.skipped
      if (edit) {
        counts.otherLayers += result.edit.otherLayers
        edits.push(edit)
      }
    } catch (error) {
      // One odd outline must not hold up the others.
      console.warn(`Changing the corners of ${glyphId} failed.`, error)
      failed += 1
    }
    if (performance.now() - since > SLICE_MS) {
      await yieldToPage()
      since = performance.now()
    }
  }
  return { counts, edits, failed }
}
