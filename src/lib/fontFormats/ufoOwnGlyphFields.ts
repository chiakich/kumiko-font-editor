import type { GlyphData } from '@/domain'

// The names glyphsLib uses, so Glyphs reads them too.
const LIB_KEYS = {
  category: 'com.schriftgestaltung.Glyphs.category',
  subCategory: 'com.schriftgestaltung.Glyphs.subCategory',
  leftMetricsKey: 'com.schriftgestaltung.Glyphs.glyph.leftMetricsKey',
  rightMetricsKey: 'com.schriftgestaltung.Glyphs.glyph.rightMetricsKey',
  widthMetricsKey: 'com.schriftgestaltung.Glyphs.glyph.widthMetricsKey',
} as const

type OwnField = keyof typeof LIB_KEYS
type Lib = Record<string, unknown>
export type OwnGlyphFields = Pick<GlyphData, OwnField>

interface LayerWithLib {
  type?: string
  sourceData?: { ufo?: unknown }
}
type GlyphWithLibs = OwnGlyphFields & { layers?: Record<string, LayerWithLib> }

const OWN_FIELDS = Object.keys(LIB_KEYS) as OwnField[]

const readValue = (lib: Lib, field: OwnField) => {
  const value = lib[LIB_KEYS[field]]
  return typeof value === 'string' && value ? value : null
}

// Every master has the glyph in a file of its own.
const listMasterLibs = (glyph: GlyphWithLibs): Lib[] =>
  Object.values(glyph.layers ?? {}).flatMap(({ type, sourceData }) => {
    const ufo = sourceData?.ufo as { lib?: Lib | null } | undefined
    return ufo && (type ?? 'master') === 'master' ? [ufo.lib ?? {}] : []
  })

const findValue = (libs: Lib[], field: OwnField) =>
  libs.map((lib) => readValue(lib, field)).find((value) => value !== null) ??
  null

export const readOwnGlyphFields = (glyph: GlyphWithLibs): OwnGlyphFields => {
  const libs = listMasterLibs(glyph)
  return Object.fromEntries(
    OWN_FIELDS.map((field) => [field, findValue(libs, field)])
  )
}

// Older versions did not read these, but kept the lib they are in.
export const fillOwnGlyphFields = (glyph: GlyphWithLibs): OwnGlyphFields => {
  const unread = OWN_FIELDS.filter((field) => glyph[field] === undefined)
  const libs = unread.length > 0 ? listMasterLibs(glyph) : []
  return Object.fromEntries(
    OWN_FIELDS.map((field) => [
      field,
      glyph[field] === undefined && libs.length > 0
        ? findValue(libs, field)
        : glyph[field],
    ])
  )
}

// What a file that was just read says comes first.
export const readPulledGlyphFields = (
  pulledLib: Lib | null | undefined,
  glyph: GlyphWithLibs
): OwnGlyphFields => {
  const others = readOwnGlyphFields(glyph)
  return Object.fromEntries(
    OWN_FIELDS.map((field) => [
      field,
      readValue(pulledLib ?? {}, field) ?? others[field],
    ])
  )
}

export const putOwnGlyphFields = (
  lib: Lib | null,
  glyph: GlyphWithLibs
): Lib | null => {
  const libs = listMasterLibs(glyph)
  let next = lib
  for (const field of OWN_FIELDS) {
    const value = glyph[field]
    if (value === undefined) continue
    const isAsRead = value
      ? libs.some((item) => readValue(item, field) === value)
      : findValue(libs, field) === null
    // Masters may disagree, and a file nobody edited has to stay as it is.
    if (isAsRead) continue
    next = { ...next }
    if (value) next[LIB_KEYS[field]] = value
    else delete next[LIB_KEYS[field]]
  }
  return next
}
