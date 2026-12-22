import {
  findCustomParameter,
  type GlyphsVersion,
} from '@/lib/fontFormats/glyphsAxes'
import type { FontInfo } from '@/domain'

type Raw = Record<string, unknown>

// `field` is where Glyphs 2 has it, `parameter` a custom parameter of the
// font, and `property` an entry of the list in Glyphs 3.
const TEXTS = [
  { key: 'copyright', field: 'copyright', property: 'copyrights' },
  { key: 'designer', field: 'designer', property: 'designers' },
  { key: 'designerURL', field: 'designerURL', property: 'designerURL' },
  { key: 'manufacturer', field: 'manufacturer', property: 'manufacturers' },
  {
    key: 'manufacturerURL',
    field: 'manufacturerURL',
    property: 'manufacturerURL',
  },
  { key: 'trademark', parameter: 'trademark', property: 'trademarks' },
  { key: 'description', parameter: 'description', property: 'descriptions' },
  { key: 'sampleText', parameter: 'sampleText', property: 'sampleTexts' },
  { key: 'licenseDescription', parameter: 'license', property: 'licenses' },
  { key: 'licenseInfoURL', parameter: 'licenseURL', property: 'licenseURL' },
  { key: 'vendorID', parameter: 'vendorID', property: 'vendorID' },
] as const
type TextEntry = (typeof TEXTS)[number]

const asArray = (value: unknown): Raw[] =>
  Array.isArray(value) ? (value as Raw[]) : []

// Localized entries are the ones with a plural key.
const isLocalized = ({ property }: TextEntry) => property.endsWith('s')

const readProperty = (document: Raw, name: string): unknown => {
  const property = asArray(document.properties).find(({ key }) => key === name)
  const values = asArray(property?.values)
  const byLanguage = ['dflt', 'ENG'].flatMap((language) =>
    values.filter((item) => item.language === language)
  )
  return property?.value ?? (byLanguage[0] ?? values[0])?.value
}

const readText = (document: Raw, entry: TextEntry): string | undefined => {
  const value =
    readProperty(document, entry.property) ??
    ('field' in entry
      ? document[entry.field]
      : findCustomParameter(document, entry.parameter)?.value)
  return value === undefined || value === null || value === ''
    ? undefined
    : String(value)
}

export const readGlyphsFontInfo = (document: Raw): Partial<FontInfo> => {
  const texts = TEXTS.flatMap((entry) => {
    const text = readText(document, entry)
    return text === undefined ? [] : [[entry.key, text]]
  })
  const numbers = (['versionMajor', 'versionMinor'] as const).flatMap((key) =>
    typeof document[key] === 'number' ? [[key, document[key]]] : []
  )
  return Object.fromEntries([...texts, ...numbers])
}

const writeProperty = (properties: Raw[], entry: TextEntry, text: string) => {
  const rest = properties.filter(({ key }) => key !== entry.property)
  if (!text) return rest
  if (!isLocalized(entry)) {
    return [...rest, { key: entry.property, value: text }]
  }
  const before = properties.find(({ key }) => key === entry.property)
  const others = asArray(before?.values).filter(
    ({ language }) => language !== 'dflt' && language !== 'ENG'
  )
  const values = [{ language: 'dflt', value: text }, ...others]
  return [...rest, { key: entry.property, values }]
}

// Only what differs from the file is written, so that a file that was not
// edited keeps its translations. `target` holds what is kept of the file.
export const writeGlyphsFontInfo = (
  target: Raw,
  fontInfo: FontInfo | undefined,
  source: Raw,
  formatVersion: GlyphsVersion
): Raw => {
  const fields: Raw = {}
  const before = readGlyphsFontInfo(target)
  const fromFile = readGlyphsFontInfo(source)
  // Projects from before the file's texts were read have no version either.
  const unread = fontInfo?.versionMajor === undefined ? fromFile : {}
  let properties = asArray(target.properties)
  let customParameters = asArray(target.customParameters)
  for (const entry of TEXTS) {
    const text = fontInfo?.[entry.key] ?? unread[entry.key] ?? ''
    if (text === (before[entry.key] ?? '')) continue
    if (formatVersion === 3) {
      properties = writeProperty(properties, entry, text)
    } else if ('field' in entry) {
      fields[entry.field] = text || undefined
    }
    if ('parameter' in entry) {
      customParameters = customParameters.filter(
        ({ name }) => name !== entry.parameter
      )
      if (text && formatVersion === 2) {
        customParameters.push({ name: entry.parameter, value: text })
      }
    }
  }
  return {
    ...fields,
    versionMajor: fontInfo?.versionMajor ?? fromFile.versionMajor ?? 1,
    versionMinor: fontInfo?.versionMinor ?? fromFile.versionMinor ?? 0,
    customParameters,
    ...(properties.length > 0 || target.properties ? { properties } : {}),
  }
}
