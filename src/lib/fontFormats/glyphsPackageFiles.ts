import {
  getGlyphsFileVersion,
  type GlyphsDocument,
} from '@/lib/fontFormats/glyphsDocument'
import { toDiskName } from '@/lib/fontFormats/glyphsFileNames'
import { isUnedited, type KeptValue } from '@/lib/fontFormats/glyphsKept'
import { parseOpenStep } from '@/lib/fontFormats/openstepParser'
import { serializeOpenStepValue } from '@/lib/fontFormats/openstepWriter'

type Raw = Record<string, unknown>
type Files = Record<string, string>

export interface GlyphsPackageData {
  packageName: string
  // By the name of the glyph, where a file is not called as Glyphs would.
  glyphFiles?: Files
  // Files that say nothing about the font itself, such as open tabs.
  otherFiles?: Files
  // The list of glyphs, where it is not the order of the project.
  order?: KeptValue
}

const FONT_INFO = 'fontinfo.plist'
const ORDER = 'order.plist'
const KERNING = 'kerning.plist'
const NOTE = 'note.md'
const KERNING_KEYS = [
  'kerningContext',
  'kerningLTR',
  'kerningRTL',
  'kerningVertical',
]
const FEATURE_LISTS = [
  { key: 'featurePrefixes', prefix: '_', name: 'name' },
  { key: 'classes', prefix: '@', name: 'name' },
  { key: 'features', prefix: '', name: 'tag' },
]

const asList = (value: unknown) =>
  Array.isArray(value) ? (value as Raw[]) : []

// Where the code of each feature, class and prefix is in a package of Glyphs 4.
const listFeatureFiles = (document: Raw) =>
  FEATURE_LISTS.flatMap(({ key, prefix, name }) => {
    const counts = new Map<string, number>()
    return asList(document[key]).map((entry, index) => {
      const stem = `${prefix}${String(entry[name] ?? entry.name ?? '')}`
      const count = (counts.get(stem) ?? 0) + 1
      counts.set(stem, count)
      const suffix = count > 1 ? `.${count}` : ''
      return { key, index, path: `features/${stem}${suffix}.fea` }
    })
  })

const mapEntry = (document: Raw, key: string, index: number, entry: Raw) => ({
  ...document,
  [key]: asList(document[key]).map((old, at) => (at === index ? entry : old)),
})

export const readFontFiles = (files: Files, packageName: string) => {
  const read = new Set([FONT_INFO, ORDER])
  let document = parseOpenStep(files[FONT_INFO]) as Raw
  if (getGlyphsFileVersion(document) >= 4) {
    if (files[KERNING]) {
      document = { ...document, ...(parseOpenStep(files[KERNING]) as Raw) }
      read.add(KERNING)
    }
    if (files[NOTE] !== undefined) {
      document = { ...document, note: files[NOTE] }
      read.add(NOTE)
    }
    for (const { key, index, path } of listFeatureFiles(document)) {
      const entry = asList(document[key])[index]
      if (files[path] === undefined || entry.code !== undefined) continue
      document = mapEntry(document, key, index, { ...entry, code: files[path] })
      read.add(path)
    }
  }
  const otherFiles = Object.fromEntries(
    Object.entries(files).filter(
      ([path]) => !read.has(path) && !path.startsWith('glyphs/')
    )
  )
  const packageData: GlyphsPackageData = {
    packageName,
    ...(Object.keys(otherFiles).length > 0 && { otherFiles }),
  }
  return {
    document: document as GlyphsDocument,
    order: files[ORDER]
      ? ((parseOpenStep(files[ORDER]) as string[]) ?? [])
      : [],
    packageData,
  }
}

const splitFontFiles = (fontInfo: Raw): Files => {
  const files: Files = {}
  let document = { ...fontInfo }
  const kerning = Object.fromEntries(
    KERNING_KEYS.flatMap((key) => {
      const value = document[key] as Raw | undefined
      delete document[key]
      return value && Object.keys(value).length > 0 ? [[key, value]] : []
    })
  )
  if (Object.keys(kerning).length > 0) {
    files[KERNING] = serializeOpenStepValue(kerning, 4)
  }
  if (typeof document.note === 'string') {
    if (document.note) files[NOTE] = document.note
    delete document.note
  }
  const used = new Set<string>()
  for (const { key, index, path } of listFeatureFiles(document)) {
    const { code, ...entry } = asList(document[key])[index]
    // What cannot be a file of its own keeps its code where it was.
    const isFree = !used.has(toDiskName(path)) && !/[\\/]/.test(path.slice(9))
    if (typeof code !== 'string' || !isFree) continue
    used.add(toDiskName(path))
    files[path] = code
    document = mapEntry(document, key, index, entry)
  }
  return { [FONT_INFO]: serializeOpenStepValue(document, 4), ...files }
}

export const writeFontFiles = (document: GlyphsDocument): Files => {
  const fontInfo: Raw = { ...document }
  delete fontInfo.glyphs
  const version = getGlyphsFileVersion(fontInfo)
  const files =
    version >= 4
      ? splitFontFiles(fontInfo)
      : { [FONT_INFO]: serializeOpenStepValue(fontInfo) }
  return { ...files, [FONT_INFO]: `${files[FONT_INFO]}\n` }
}

export const writeOrderFile = (
  glyphNames: readonly string[],
  version: number,
  kept?: KeptValue
): Files => ({
  [ORDER]: serializeOpenStepValue(
    kept && isUnedited(kept, glyphNames) ? kept.was : glyphNames,
    version
  ),
})
