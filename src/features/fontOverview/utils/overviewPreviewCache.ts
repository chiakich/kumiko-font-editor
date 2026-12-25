import { OVERVIEW_MAX_RESIDENT_GLYPH_GEOMETRY } from '@/features/fontOverview/utils/overviewGeometryWindow'
import type { GlyphPreviewData } from '@/lib/glyph/glyphPreviewData'

export interface CachedOverviewPreview {
  cacheKey: string
  preview: GlyphPreviewData
}

export type OverviewPreviewCache = Record<string, CachedOverviewPreview>

interface PreviewResult {
  cacheKey: string
  glyphId: string
  preview: GlyphPreviewData | null
}

// A key names the outlines in memory. Once those are let go of, the preview
// never fits again, so more of them than outlines would only fill the memory.
export const addOverviewPreviews = (
  cache: OverviewPreviewCache,
  results: PreviewResult[],
  latestKeys: ReadonlyMap<string, string>,
  maxPreviews = OVERVIEW_MAX_RESIDENT_GLYPH_GEOMETRY
): OverviewPreviewCache => {
  const current = results.filter(
    ({ cacheKey, glyphId }) => latestKeys.get(glyphId) === cacheKey
  )
  if (current.every(({ glyphId, preview }) => !preview && !cache[glyphId])) {
    return cache
  }
  const next = new Map(Object.entries(cache))
  for (const { cacheKey, glyphId, preview } of current) {
    // Added anew, so that the oldest come first.
    next.delete(glyphId)
    if (preview) next.set(glyphId, { cacheKey, preview })
  }
  for (const glyphId of next.keys()) {
    if (next.size <= maxPreviews) break
    if (!latestKeys.has(glyphId)) next.delete(glyphId)
  }
  return Object.fromEntries(next)
}
