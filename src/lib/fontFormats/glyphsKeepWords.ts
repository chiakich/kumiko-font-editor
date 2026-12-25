import type {
  FontData,
  GlyphComponentRef,
  GlyphData,
  GlyphLayerContent,
} from '@/domain'
import {
  createBaseGlyphsDocument,
  createGlyphsRecordFromFontDataGlyph,
  listExactOfComponent,
  listExactOfContent,
  listExactOfPath,
  makeGlyphsRecordContext,
  type GlyphsDocumentOptions,
} from '@/lib/fontFormats/glyphsExport'
import type { GlyphsDocument } from '@/lib/fontFormats/glyphsDocument'
import {
  isSameValue,
  keepValue,
  listKept,
  markWritten,
  type Kept,
} from '@/lib/fontFormats/glyphsKept'

type Raw = Record<string, unknown>
type WithSource = Pick<GlyphData, 'sourceData'>

const SHAPE_KEYS = new Set(['shapes', 'paths', 'components'])
const WITHOUT_BACKGROUND = new Set([...SHAPE_KEYS, 'background'])
const LAYERS_KEY = new Set(['layers'])

const asList = (value: unknown) =>
  Array.isArray(value) ? (value as Raw[]) : []

// Kumiko once wrote places on the axes as Glyphs 2 does into other files.
const OLD_CONVERSION = /^(weight|width|custom)Value|^interpolation/

const listMended = (document: Raw) =>
  document['.formatVersion'] === undefined
    ? []
    : ['fontMaster', 'instances'].filter((key) =>
        asList(document[key])
          .flatMap(Object.keys)
          .some((field) => OLD_CONVERSION.test(field))
      )

const setKept = (item: WithSource, kept: Kept | undefined) => {
  if (!kept) return
  item.sourceData = {
    ...item.sourceData,
    glyphs: { ...(item.sourceData?.glyphs as Raw | undefined), kept },
  }
}

const keepComponent = (item: GlyphComponentRef, raw: Raw, written: Raw) => {
  if (!isSameValue(raw, written)) {
    setKept(item, {
      whole: keepValue(raw, listExactOfComponent(item, written)),
    })
  }
}

const keepShapes = (layer: GlyphLayerContent, raw: Raw, written: Raw) => {
  const { paths, componentRefs } = layer
  const lists = [
    ...(raw.shapes
      ? [[asList(raw.shapes), asList(written.shapes)]]
      : [
          [asList(raw.paths), asList(written.paths)],
          [asList(raw.components), asList(written.components)],
        ]),
  ]
  const isAsRead = lists.every(([was, now]) => was.length === now.length)
  if (!isAsRead) return
  let pathCount = 0
  let componentCount = 0
  for (const [was, now] of lists) {
    was.forEach((shape, index) => {
      if (shape.nodes) {
        const path = paths[pathCount++]
        setKept(
          path,
          listKept(shape, now[index], listExactOfPath(path, now[index]))
        )
      } else if (shape.ref || shape.name) {
        keepComponent(componentRefs[componentCount++], shape, now[index])
      }
    })
  }
}

const keepContent = (
  content: GlyphLayerContent,
  raw: Raw,
  written: Raw,
  except = SHAPE_KEYS
) => {
  keepShapes(content, raw, written)
  const exact = listExactOfContent(content, written)
  setKept(content, listKept(raw, written, exact, except))
}

// Marks in a font that was just read all that would not be written back as it
// was, and returns the same for what the file says of the font.
export const keepWordsOfFile = (
  fontData: FontData,
  document: GlyphsDocument,
  metadata: Raw | null,
  options: GlyphsDocumentOptions
): Record<string, string> => {
  const context = makeGlyphsRecordContext(fontData, metadata, options)
  for (const raw of asList(document.glyphs)) {
    const glyph = fontData.glyphs[String(raw.glyphname ?? raw.name)]
    if (!glyph) continue
    const written: Raw = createGlyphsRecordFromFontDataGlyph(
      undefined,
      glyph,
      options.formatVersion,
      context
    )
    const layerById = new Map(
      asList(written.layers).map((layer) => [layer.layerId, layer])
    )
    for (const rawLayer of asList(raw.layers)) {
      const layer = glyph.layers?.[String(rawLayer.layerId)]
      const writtenLayer = layerById.get(rawLayer.layerId)
      if (!layer || !writtenLayer) continue
      const { background } = layer
      if (background && writtenLayer.background) {
        keepContent(
          background,
          rawLayer.background as Raw,
          writtenLayer.background as Raw
        )
      }
      keepContent(
        layer,
        rawLayer,
        writtenLayer,
        background ? WITHOUT_BACKGROUND : SHAPE_KEYS
      )
    }
    setKept(glyph, listKept(raw, written, written, LAYERS_KEY))
  }

  const base: Raw = createBaseGlyphsDocument(fontData, metadata, options)
  const marks: Record<string, string> = {}
  const skipped = new Set(['glyphs', ...listMended(document)])
  for (const key of new Set([...Object.keys(document), ...Object.keys(base)])) {
    if (!skipped.has(key) && !isSameValue(document[key], base[key])) {
      marks[key] = markWritten(base[key])
    }
  }
  return marks
}
