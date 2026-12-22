import { buildSfntInWorker } from '@/lib/fontFormats/previewSfntWorkerClient'
import { getBinaryExportGlyphList } from '@/lib/fontFormats/fontBinaryFormat'
import { compileManagedFontFeatures } from '@/lib/openTypeFeatures/compileManagedFontFeatures'
import type { OpenTypeFeaturesState } from '@/lib/openTypeFeatures'
import { useStore } from '@/store'
import type { FontData } from '@/domain'

// Store updates are immutable, so object identity is the change signal: a new
// fontData or features object means the compiled preview font is stale.
const cache = new WeakMap<FontData, WeakMap<object, Promise<ArrayBuffer>>>()

// Stand-in cache key for a font with no feature state at all.
const NO_FEATURES_KEY = {}

// Rule and kerning edits leave the glyphs alone, and drawing them is most of
// the work, so the font without features is kept on its own.
const outlineFontCache = new WeakMap<
  FontData['glyphs'],
  { key: string; buffer: Promise<ArrayBuffer> }
>()

const getOutlineFontBuffer = (fontData: FontData) => {
  const { projectId } = useStore.getState()
  const { fontInfo, unitsPerEm, lineMetricsHorizontalLayout, glyphOrder } =
    fontData
  const key = JSON.stringify([
    projectId,
    fontInfo,
    unitsPerEm,
    lineMetricsHorizontalLayout,
    glyphOrder,
  ])
  const cached = outlineFontCache.get(fontData.glyphs)
  if (cached?.key === key) {
    return cached.buffer
  }
  const buffer = buildSfntInWorker({
    projectId,
    fontData: { fontInfo, unitsPerEm, lineMetricsHorizontalLayout },
    glyphs: getBinaryExportGlyphList(fontData),
  })
  outlineFontCache.set(fontData.glyphs, { key, buffer })
  buffer.catch(() => {
    if (outlineFontCache.get(fontData.glyphs)?.buffer === buffer) {
      outlineFontCache.delete(fontData.glyphs)
    }
  })
  return buffer
}

const buildPreviewFontBuffer = async (
  fontData: FontData,
  openTypeFeatures: OpenTypeFeaturesState | undefined
): Promise<ArrayBuffer> => {
  // The outline serialization runs in a worker; the feature compile runs on
  // the shared persistent compiler worker. The main thread only coordinates.
  const outlineFont = await getOutlineFontBuffer(fontData)
  // The compiler takes its input buffer over, so it gets a copy.
  return compileManagedFontFeatures(
    outlineFont.slice(0),
    openTypeFeatures,
    {
      kerningGroups: fontData.kerningGroups,
      kerningPairs: fontData.kerningPairs,
      verticalKerningPairs: fontData.verticalKerningPairs,
      availableGlyphIds: new Set(
        getBinaryExportGlyphList(fontData).map((glyph) => glyph.id)
      ),
    },
    { keepOutlines: true }
  )
}

// Compiles the current canonical font (outlines + feature state) into a binary
// the shaping preview can hand to HarfBuzz. The result is cached per state
// identity: typing in the preview never recompiles, only editing does.
export const getShapingPreviewFontBuffer = (
  fontData: FontData,
  openTypeFeatures: OpenTypeFeaturesState | undefined
): Promise<ArrayBuffer> => {
  let byFeatures = cache.get(fontData)
  if (!byFeatures) {
    byFeatures = new WeakMap()
    cache.set(fontData, byFeatures)
  }
  const featuresKey = openTypeFeatures ?? NO_FEATURES_KEY
  let pending = byFeatures.get(featuresKey)
  if (!pending) {
    pending = buildPreviewFontBuffer(fontData, openTypeFeatures)
    byFeatures.set(featuresKey, pending)
    // A failed compile must not be sticky, or the preview can never recover.
    pending.catch(() => byFeatures?.delete(featuresKey))
  }
  return pending
}
