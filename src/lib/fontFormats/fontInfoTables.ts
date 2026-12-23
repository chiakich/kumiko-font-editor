import type { FontData, FontInfo, GlyphData } from '@/domain'
import { getGlyphUnicodes } from '@/lib/glyph/glyphUnicode'
import { readFontTables, replaceFontTables } from '@/lib/fontFormats/cmapTable'
import { WEIGHT_CLASSES } from '@/lib/fontFormats/glyphsMasters'
import { makeNameTable, type FontNames } from '@/lib/fontFormats/nameTable'

export interface ExportStyle {
  familyName?: string
  styleName?: string
  weightClass?: number
  widthClass?: number
  italicAngle?: number
  isBold?: boolean
  isItalic?: boolean
}

type FontInfoSource = Pick<
  FontData,
  'fontInfo' | 'unitsPerEm' | 'lineMetricsHorizontalLayout'
>

const TEXT_FIELDS = {
  copyright: 'copyright',
  trademark: 'trademark',
  manufacturer: 'manufacturer',
  designer: 'designer',
  description: 'description',
  manufacturerURL: 'manufacturerURL',
  designerURL: 'designerURL',
  license: 'licenseDescription',
  licenseURL: 'licenseInfoURL',
  sampleText: 'sampleText',
} as const satisfies Record<string, keyof FontInfo>

// The language editor of the font settings does not show these.
const HIDDEN_TEXTS = [
  'description',
  'designerURL',
  'manufacturerURL',
  'sampleText',
]

// Languages of Mac names that Windows calls something else.
const WINDOWS_LANGUAGES: Record<string, string> = {
  'zh-Hant': 'zh-TW',
  'zh-Hans': 'zh',
}

const joinWords = (...words: string[]) => words.filter(Boolean).join(' ')

const readNumber = (fontInfo: FontInfo | undefined, key: string) => {
  const value = fontInfo?.customData?.[key]
  return typeof value === 'number' ? value : undefined
}

const readNumbers = (fontInfo: FontInfo | undefined, key: string) => {
  const value = fontInfo?.customData?.[key]
  return Array.isArray(value) && value.every((item) => typeof item === 'number')
    ? (value as number[])
    : undefined
}

const readText = (fontInfo: FontInfo | undefined, key: string) => {
  const value = fontInfo?.customData?.[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

const readLocalized = (
  fontInfo: FontInfo | undefined,
  key: string
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(fontInfo?.localizedNames?.[key] ?? {})
      .filter(([, value]) => value.trim())
      .map(([language, value]) => [
        WINDOWS_LANGUAGES[language] ?? language,
        value,
      ])
  )

const WEIGHT_NAMES = [
  'Thin',
  'ExtraLight',
  'Light',
  'Regular',
  'Medium',
  'SemiBold',
  'Bold',
  'ExtraBold',
  'Black',
]

export const getWeightName = (weightClass: number) =>
  WEIGHT_NAMES[weightClass / 100 - 1]

const BOLD_NAME = /^(粗體|粗体|ボールド)$/
const REGULAR_NAME =
  /^(regular|normal|標準體?|标准体?|常規體?|常规体?|レギュラー)$/i

export const isRegularName = (name: string) => REGULAR_NAME.test(name)

export const getWeightClassByName = (styleName: string) => {
  const name = styleName.replace(/[\s-]|italic|oblique/gi, '').toLowerCase()
  const step = /^w([1-9])$/.exec(name)
  if (BOLD_NAME.test(name)) return 700
  if (REGULAR_NAME.test(name)) return 400
  return step
    ? Number(step[1]) * 100
    : Object.entries(WEIGHT_CLASSES).find(
        ([key]) => key.toLowerCase() === name
      )?.[1]
}

const resolveStyle = (fontInfo: FontInfo | undefined, input: ExportStyle) => {
  const styleName =
    input.styleName ||
    readLocalized(fontInfo, 'preferredSubfamily').en ||
    readLocalized(fontInfo, 'fontSubfamily').en ||
    'Regular'
  const italicAngle =
    input.italicAngle ?? readNumber(fontInfo, 'italicAngle') ?? 0
  const isItalic =
    Boolean(input.isItalic || italicAngle) ||
    /(italic|oblique)$/i.test(styleName)
  const isBold =
    Boolean(input.isBold) ||
    /^bold\s*(italic|oblique)?$/i.test(styleName) ||
    BOLD_NAME.test(styleName)
  const upright = styleName.replace(/\s*(italic|oblique)$/i, '')
  return {
    styleName,
    italicAngle,
    isItalic,
    isBold,
    // Menus of older apps have these four styles, so the rest of the name goes
    // to the family there.
    linkedStyle:
      joinWords(isBold ? 'Bold' : '', isItalic ? 'Italic' : '') || 'Regular',
    familyPart: (isBold ? upright.replace(/\s*\bbold$/i, '') : upright)
      .replace(REGULAR_NAME, '')
      .replace(BOLD_NAME, ''),
    weightClass: Math.min(
      input.weightClass ||
        readNumber(fontInfo, 'openTypeOS2WeightClass') ||
        getWeightClassByName(styleName) ||
        400,
      1000
    ),
    widthClass:
      input.widthClass ?? readNumber(fontInfo, 'openTypeOS2WidthClass') ?? 5,
  }
}

const getVersion = (fontInfo: FontInfo | undefined) => {
  const text = readText(fontInfo, 'openTypeNameVersion')
  const [whole, major, minor] = /(\d+)(?:\.(\d+))?/.exec(text ?? '') ?? []
  const { versionMajor, versionMinor = 0 } = fontInfo ?? {}
  // The text is from before the numbers were edited if they differ.
  if (
    text &&
    whole &&
    (versionMajor === undefined ||
      (Number(major) === versionMajor && Number(minor ?? 0) === versionMinor))
  ) {
    return { text, revision: Number(whole) }
  }
  const number = `${versionMajor ?? 1}.${String(versionMinor).padStart(3, '0')}`
  return { text: `Version ${number}`, revision: Number(number) }
}

const buildNames = (
  fontInfo: FontInfo | undefined,
  input: ExportStyle,
  postScriptName: string
): FontNames => {
  const { styleName, linkedStyle, familyPart } = resolveStyle(fontInfo, input)
  const ownFamily = fontInfo?.familyName || 'KumikoExport'
  const familyName = input.familyName || ownFamily
  const families: Record<string, string> = { en: familyName }
  if (familyName === ownFamily) {
    const typographic = readLocalized(fontInfo, 'preferredFamily')
    const linked = readLocalized(fontInfo, 'fontFamily')
    const formerStyle = readLocalized(fontInfo, 'preferredSubfamily').en
    for (const language of Object.keys({ ...linked, ...typographic })) {
      const name =
        typographic[language] ??
        (formerStyle && linked[language].endsWith(` ${formerStyle}`)
          ? linked[language].slice(0, -formerStyle.length - 1)
          : linked[language])
      // A copy of the English name does not follow when that is changed.
      if (language !== 'en' && ![typographic.en, linked.en].includes(name)) {
        families[language] = name
      }
    }
  }
  const byLanguage = (getName: (family: string, language: string) => string) =>
    Object.fromEntries(
      Object.entries(families).map(([language, family]) => [
        language,
        getName(family, language),
      ])
    )
  const fullNames = readLocalized(fontInfo, 'fullName')
  const isOneMenuStyle =
    !familyPart && styleName.toLowerCase() === linkedStyle.toLowerCase()
  const wwsFamily = readText(fontInfo, 'openTypeNameWWSFamilyName')
  const version = getVersion(fontInfo).text

  const importedTexts = (key: string) =>
    Object.values(fontInfo?.openTypeNameRecords ?? {}).flatMap((platform) =>
      Object.values(platform?.[key] ?? {})
    )
  const texts = Object.entries(TEXT_FIELDS).map(([key, field]) => {
    const values = readLocalized(fontInfo, key)
    const own = fontInfo?.[field]?.trim()
    if (!own) {
      // An import fills the field in, so it was emptied since.
      const imported = importedTexts(key)
      const added = Object.entries(values).filter(
        ([, value]) => !HIDDEN_TEXTS.includes(key) && !imported.includes(value)
      )
      return [key, Object.fromEntries(added)] as const
    }
    return [
      key,
      !Object.values(values).includes(own) ? { ...values, en: own } : values,
    ] as const
  })
  return {
    ...Object.fromEntries(
      texts.filter(([, values]) => Object.keys(values).length > 0)
    ),
    fontFamily: byLanguage((family) => joinWords(family, familyPart)),
    fontSubfamily: byLanguage(() => linkedStyle),
    uniqueID: {
      en:
        readText(fontInfo, 'openTypeNameUniqueID') ??
        [version, fontInfo?.vendorID, postScriptName].filter(Boolean).join(';'),
    },
    fullName: byLanguage((family, language) =>
      !input.styleName && fullNames[language]?.startsWith(family)
        ? fullNames[language]
        : joinWords(family, styleName)
    ),
    version: { en: version },
    postScriptName: { en: postScriptName },
    ...(!isOneMenuStyle && {
      preferredFamily: byLanguage((family) => family),
      preferredSubfamily: byLanguage(() => styleName),
    }),
    ...(wwsFamily && { wwsFamily: { en: wwsFamily } }),
  }
}

// Characters that only fonts for that code page are likely to have.
const CODE_PAGE_SAMPLES: Array<[bit: number, characters: string]> = [
  [0, 'A'],
  [1, 'Ľ'],
  [2, 'Б'],
  [3, 'Ά'],
  [4, 'İ'],
  [5, 'א'],
  [6, 'ر'],
  [7, 'ŗ'],
  [8, '₫'],
  [16, 'ๅ'],
  [17, 'あア'],
  [18, '这们说'],
  [19, '가'],
  [20, '們說ㄅ'],
]

const listCodePageBits = (glyphs: GlyphData[]) => {
  const used = new Set(
    glyphs.flatMap((glyph) =>
      getGlyphUnicodes(glyph).map((unicode) => Number.parseInt(unicode, 16))
    )
  )
  const bits = CODE_PAGE_SAMPLES.filter(([, characters]) =>
    [...characters].some((character) => used.has(character.codePointAt(0)!))
  ).map(([bit]) => bit)
  return bits.length > 0 ? bits : [0]
}

const toBitWords = (bits: number[], count: number) =>
  Array.from({ length: count }, (_, word) =>
    bits
      .filter((bit) => Math.floor(bit / 32) === word)
      .reduce((value, bit) => (value | (1 << (bit % 32))) >>> 0, 0)
  )

// In OS/2 order, for 1000 units.
const SMALL_LETTERS_AND_STRIKEOUT = [
  650, 699, 0, 140, 650, 699, 0, 479, 49, 258,
]

const ITALIC = 0
const BOLD = 5
const REGULAR = 6

export const makeInfoTables = (
  font: ArrayBuffer,
  {
    fontData,
    glyphs,
    postScriptName,
    ...input
  }: ExportStyle & {
    fontData: FontInfoSource
    glyphs: GlyphData[]
    postScriptName: string
  }
): Record<string, Uint8Array> => {
  const { fontInfo, unitsPerEm = 1000 } = fontData
  const style = resolveStyle(fontInfo, input)
  const tables = readFontTables(font)
  const edit = (tag: string) => {
    const bytes = tables.get(tag)!.slice()
    return { bytes, view: new DataView(bytes.buffer) }
  }
  const number = (key: string) => readNumber(fontInfo, key)

  const os2 = edit('OS/2')
  os2.view.setUint16(0, 4)
  os2.view.setUint16(4, style.weightClass)
  os2.view.setUint16(6, style.widthClass)
  const embedding = readNumbers(fontInfo, 'openTypeOS2Type') ?? []
  os2.view.setUint16(8, toBitWords(embedding, 1)[0])
  SMALL_LETTERS_AND_STRIKEOUT.forEach((value, index) =>
    os2.view.setInt16(10 + index * 2, Math.round((value * unitsPerEm) / 1000))
  )
  const [familyClass = 0, subclass = 0] =
    readNumbers(fontInfo, 'openTypeOS2FamilyClass') ?? []
  os2.view.setInt8(30, familyClass)
  os2.view.setUint8(31, subclass)
  readNumbers(fontInfo, 'openTypeOS2Panose')
    ?.slice(0, 10)
    .forEach((value, index) => os2.view.setUint8(32 + index, value))
  const unicodeRanges = readNumbers(fontInfo, 'openTypeOS2UnicodeRanges')
  if (unicodeRanges?.length) {
    toBitWords(unicodeRanges, 4).forEach((word, index) =>
      os2.view.setUint32(42 + index * 4, word)
    )
  }
  const vendor = (
    fontInfo?.vendorID?.replace(/[^\x20-\x7e]/g, '').trim() || 'NONE'
  ).padEnd(4)
  for (let index = 0; index < 4; index += 1) {
    os2.view.setUint8(58 + index, vendor.charCodeAt(index))
  }
  const selection = [
    ...(readNumbers(fontInfo, 'openTypeOS2Selection') ?? []).filter(
      (bit) => ![ITALIC, BOLD, REGULAR].includes(bit)
    ),
    ...(style.isItalic ? [ITALIC] : []),
    ...(style.isBold ? [BOLD] : []),
    ...(style.isItalic || style.isBold ? [] : [REGULAR]),
  ]
  os2.view.setUint16(62, toBitWords(selection, 1)[0])
  const ascender = number('openTypeOS2TypoAscender') ?? os2.view.getInt16(68)
  const descender = number('openTypeOS2TypoDescender') ?? os2.view.getInt16(70)
  os2.view.setInt16(68, ascender)
  os2.view.setInt16(70, descender)
  os2.view.setInt16(72, number('openTypeOS2TypoLineGap') ?? 0)
  os2.view.setUint16(
    74,
    number('openTypeOS2WinAscent') ?? os2.view.getUint16(74)
  )
  os2.view.setUint16(
    76,
    // Some take this for a position.
    Math.abs(number('openTypeOS2WinDescent') ?? os2.view.getUint16(76))
  )
  const codePages = readNumbers(fontInfo, 'openTypeOS2CodePageRanges')
  toBitWords(
    codePages?.length ? codePages : listCodePageBits(glyphs),
    2
  ).forEach((word, index) => os2.view.setUint32(78 + index * 4, word))
  const lines = fontData.lineMetricsHorizontalLayout
  os2.view.setInt16(86, lines?.xHeight?.value ?? os2.view.getInt16(86))
  os2.view.setInt16(88, lines?.capHeight?.value ?? os2.view.getInt16(88))

  const head = edit('head')
  head.view.setInt32(
    4,
    Math.min(Math.round(getVersion(fontInfo).revision * 0x10000), 0x7fffffff)
  )
  head.view.setUint16(44, (style.isBold ? 1 : 0) | (style.isItalic ? 2 : 0))

  const hhea = edit('hhea')
  hhea.view.setInt16(4, number('openTypeHheaAscender') ?? ascender)
  hhea.view.setInt16(6, number('openTypeHheaDescender') ?? descender)
  hhea.view.setInt16(8, number('openTypeHheaLineGap') ?? 0)

  const post = edit('post')
  post.view.setInt32(4, Math.round(style.italicAngle * 0x10000))
  post.view.setInt16(
    8,
    number('postscriptUnderlinePosition') ?? Math.round(unitsPerEm * -0.075)
  )
  post.view.setInt16(
    10,
    number('postscriptUnderlineThickness') ?? Math.round(unitsPerEm * 0.05)
  )
  return {
    'OS/2': os2.bytes,
    head: head.bytes,
    hhea: hhea.bytes,
    post: post.bytes,
    name: makeNameTable(
      buildNames(fontInfo, input, postScriptName),
      tables.get('name')
    ),
  }
}

export const getExportStyleName = (
  fontInfo: FontInfo | undefined,
  input: ExportStyle
) => resolveStyle(fontInfo, input).styleName

// A name in ASCII, so that weights with Chinese names stay apart.
export const getPostScriptStyleName = (
  fontInfo: FontInfo | undefined,
  input: ExportStyle
) => {
  const { styleName, weightClass } = resolveStyle(fontInfo, input)
  return /[a-z0-9]/i.test(styleName)
    ? styleName
    : (getWeightName(weightClass) ?? `W${weightClass}`)
}

// varLib takes these from the axes, which may have units of their own.
export const copyStyleClasses = (from: ArrayBuffer, font: ArrayBuffer) => {
  const source = readFontTables(from)
  const tables = readFontTables(font)
  const copy = (tag: string) => {
    const bytes = tables.get(tag)!.slice()
    bytes.set(source.get(tag)!.subarray(4, 8), 4)
    return bytes
  }
  return replaceFontTables(font, { 'OS/2': copy('OS/2'), post: copy('post') })
}
