import { buildSfntInWorker } from '@/lib/fontFormats/previewSfntWorkerClient'
import { getBinaryExportGlyphList } from '@/lib/fontFormats/fontBinaryFormat'
import { compileManagedFontFeatures } from '@/lib/openTypeFeatures/compileManagedFontFeatures'
import type { OpenTypeFeaturesState } from '@/lib/openTypeFeatures'
import { useStore } from '@/store'
import type { FontData } from '@/domain'
import {
  getDefaultMasterId,
  listMasterIdsWithLayers,
} from '@/font/designspaceLocation'
import { getMasterKerningPairs } from '@/lib/kerning/resolveKerning'

// Undo history keeps old fontData objects alive, so buffers are not tied to
// them: only the latest fonts are kept. Two compiled ones, because the kerning
// view and the workspace pass different feature states.
const COMPILED_FONT_LIMIT = 2

interface CompiledFont {
  fontData: FontData
  openTypeFeatures: OpenTypeFeaturesState | undefined
  masterId: string | null
  buffer: Promise<ArrayBuffer>
}

let compiledFonts: CompiledFont[] = []

// Rule and kerning edits leave the glyphs alone, and drawing them is most of
// the work, so the font without features is kept on its own.
let outlineFont: {
  glyphs: FontData['glyphs']
  key: string
  buffer: Promise<ArrayBuffer>
} | null = null

const getOutlineFontBuffer = (fontData: FontData, masterId: string | null) => {
  const { projectId } = useStore.getState()
  const { fontInfo, unitsPerEm, lineMetricsHorizontalLayout, glyphOrder } =
    fontData
  const masterIds = [
    masterId,
    getDefaultMasterId(fontData, Object.values(fontData.glyphs)),
  ]
  const key = JSON.stringify([
    projectId,
    masterIds,
    fontInfo,
    unitsPerEm,
    lineMetricsHorizontalLayout,
    glyphOrder,
  ])
  if (outlineFont?.glyphs === fontData.glyphs && outlineFont.key === key) {
    return outlineFont.buffer
  }
  const buffer = buildSfntInWorker({
    projectId,
    fontData: { fontInfo, unitsPerEm, lineMetricsHorizontalLayout },
    glyphs: getBinaryExportGlyphList(fontData),
    masterIds,
  })
  outlineFont = { glyphs: fontData.glyphs, key, buffer }
  buffer.catch(() => {
    if (outlineFont?.buffer === buffer) {
      outlineFont = null
    }
  })
  return buffer
}

const buildPreviewFontBuffer = async (
  fontData: FontData,
  openTypeFeatures: OpenTypeFeaturesState | undefined,
  masterId: string | null
): Promise<ArrayBuffer> => {
  // The outline serialization runs in a worker; the feature compile runs on
  // the shared persistent compiler worker. The main thread only coordinates.
  const outlineBuffer = await getOutlineFontBuffer(fontData, masterId)
  const kerningMasterId =
    masterId &&
    listMasterIdsWithLayers(Object.values(fontData.glyphs)).has(masterId)
      ? masterId
      : null
  // The compiler takes its input buffer over, so it gets a copy.
  return compileManagedFontFeatures(
    outlineBuffer.slice(0),
    openTypeFeatures,
    {
      kerningGroups: fontData.kerningGroups,
      kerningPairs: getMasterKerningPairs(fontData, kerningMasterId),
      verticalKerningPairs: getMasterKerningPairs(
        fontData,
        kerningMasterId,
        'vertical'
      ),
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
  openTypeFeatures: OpenTypeFeaturesState | undefined,
  masterId: string | null
): Promise<ArrayBuffer> => {
  const cached = compiledFonts.find(
    (font) =>
      font.fontData === fontData &&
      font.openTypeFeatures === openTypeFeatures &&
      font.masterId === masterId
  )
  if (cached) {
    return cached.buffer
  }
  const buffer = buildPreviewFontBuffer(fontData, openTypeFeatures, masterId)
  compiledFonts = [
    { fontData, openTypeFeatures, masterId, buffer },
    ...compiledFonts,
  ].slice(0, COMPILED_FONT_LIMIT)
  // A failed compile must not be sticky, or the preview can never recover.
  buffer.catch(() => {
    compiledFonts = compiledFonts.filter((font) => font.buffer !== buffer)
  })
  return buffer
}
