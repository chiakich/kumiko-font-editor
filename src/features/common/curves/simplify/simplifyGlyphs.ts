import type { FontData } from '@/domain'
import { getBatchLayer } from '@/font/designspaceLocation'
import {
  readGlyphSimplifier,
  USUAL_TOLERANCE,
} from '@/lib/curves/simplify/simplifyGlyph'
import { pickOutlineKind } from '@/lib/strokes/reshapeStroke'
import { yieldToPage } from '@/lib/yieldToPage'
import { useStore } from '@/store'
import { readLoadKey, useContourLocks } from '@/store/contourLocks'
import type { OutlineEdit } from '@/store/types'
import {
  isWorthIt,
  LEAST_BATCH_GAIN,
} from '@/features/common/curves/simplify/simplifyLevel'
import { toOutlineEdit } from '@/features/common/curves/simplify/outlineEdit'

const SLICE_MS = 30

// With the usual tolerance, in slices that leave the page time to answer.
export const simplifyGlyphs = async (
  fontData: FontData,
  glyphIds: string[],
  masterId: string | null
) => {
  const edits: OutlineEdit[] = []
  const counts = { before: 0, after: 0, otherLayers: 0, failed: 0, left: 0 }
  const usualKind = pickOutlineKind([], fontData)
  const { loadKey, glyphs: locks } = useContourLocks.getState()
  const hasLocks = loadKey === readLoadKey(useStore.getState())
  let since = performance.now()
  for (const glyphId of new Set(glyphIds)) {
    const glyph = fontData.glyphs[glyphId]
    const layer = getBatchLayer(glyph, masterId)
    if (!glyph || !layer) continue
    const selection = {
      nodeIds: [],
      segment: null,
      lockedPathIds: new Set(
        hasLocks ? locks[glyphId]?.layers[layer.id] : undefined
      ),
    }
    try {
      const { layers, before, simplify } = readGlyphSimplifier(
        glyph,
        layer,
        selection,
        {
          unitsPerEm: fontData.unitsPerEm ?? 1000,
          fallbackKind: usualKind,
        }
      )
      const result = simplify(USUAL_TOLERANCE)
      if (!isWorthIt(result, LEAST_BATCH_GAIN)) {
        if (before > 0) counts.left += 1
      } else {
        counts.before += result.before
        counts.after += result.after
        counts.otherLayers += layers.length - 1
        edits.push(toOutlineEdit(glyph, result.paths))
      }
    } catch (error) {
      // One odd outline must not hold up the others.
      console.warn(`Reducing the points of ${glyphId} failed.`, error)
      counts.failed += 1
    }
    if (performance.now() - since > SLICE_MS) {
      await yieldToPage()
      since = performance.now()
    }
  }
  return { edits, counts }
}
