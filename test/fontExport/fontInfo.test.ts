import opentype from 'opentype.js'
import { expect, it } from 'vitest'
import type { FontInfo, GlyphData } from '@/domain'
import {
  exportGlyphListAsBinary,
  importBinaryFontFile,
} from '@/lib/fontFormats/fontBinaryFormat'
import type { ExportStyle } from '@/lib/fontFormats/fontInfoTables'

const makeGlyph = (character: string) =>
  ({
    id: character,
    name: character,
    unicodes: [character.codePointAt(0)!.toString(16).toUpperCase()],
    activeLayerId: 'm',
    layerOrder: ['m'],
    layers: {
      m: {
        id: 'm',
        name: 'm',
        type: 'master',
        associatedMasterId: 'm',
        paths: [],
        componentRefs: [],
        anchors: [],
        guidelines: [],
        metrics: { width: 1000, lsb: 0, rsb: 0 },
      },
    },
  }) as GlyphData

const exportFont = async (
  fontInfo: Partial<FontInfo>,
  style: ExportStyle = {},
  characters = 'A們'
) => {
  const blob = await exportGlyphListAsBinary({
    ...style,
    fontData: {
      unitsPerEm: 1000,
      lineMetricsHorizontalLayout: {
        ascender: { value: 880 },
        descender: { value: -120 },
        xHeight: { value: 510 },
        capHeight: { value: 730 },
      },
      fontInfo: { customData: {}, ...fontInfo },
    },
    glyphs: [...characters].map(makeGlyph),
    format: 'otf',
  })
  const buffer = await blob.arrayBuffer()
  const font = opentype.parse(buffer) as unknown as {
    names: { windows: Record<string, Record<string, string>> }
    tables: Record<string, Record<string, number>>
  }
  return { buffer, names: font.names, tables: font.tables }
}

const INFO: Partial<FontInfo> = {
  familyName: 'Round',
  copyright: '(c) Someone',
  licenseDescription: 'OFL',
  licenseInfoURL: 'https://openfontlicense.org',
  designer: 'New designer',
  vendorID: 'KMK',
  versionMajor: 2,
  versionMinor: 5,
  localizedNames: {
    fontFamily: { en: 'Round', 'zh-TW': '粉圓', ja: 'Round' },
    designer: { en: 'Former designer', 'zh-TW': '設計師' },
  },
  customData: {
    openTypeNameVersion: 'Version 1.000',
    openTypeOS2Type: [2],
    openTypeOS2Selection: [7],
    openTypeOS2WinAscent: 1100,
    openTypeOS2WinDescent: 300,
    openTypeHheaAscender: 1000,
    openTypeHheaDescender: -250,
    openTypeHheaLineGap: 90,
    postscriptUnderlinePosition: -140,
    postscriptUnderlineThickness: 60,
  },
}

it('writes the names of the font settings in every language', async () => {
  const { names, tables } = await exportFont(INFO)
  expect(Object.keys(names)).toEqual(['windows'])
  expect(names.windows).toEqual({
    copyright: { en: '(c) Someone' },
    license: { en: 'OFL' },
    licenseURL: { en: 'https://openfontlicense.org' },
    designer: { en: 'New designer', 'zh-TW': '設計師' },
    fontFamily: { en: 'Round', 'zh-TW': '粉圓' },
    fontSubfamily: { en: 'Regular', 'zh-TW': 'Regular' },
    fullName: { en: 'Round Regular', 'zh-TW': '粉圓 Regular' },
    // The numbers were edited after the text was read.
    version: { en: 'Version 2.005' },
    uniqueID: { en: 'Version 2.005;KMK;Round-Regular' },
    postScriptName: { en: 'Round-Regular' },
  })
  expect(tables.head.fontRevision).toBeCloseTo(2.005, 3)
})

it('writes the metrics of the font settings', async () => {
  const { tables } = await exportFont(INFO)
  expect(tables.hhea).toMatchObject({
    ascender: 1000,
    descender: -250,
    lineGap: 90,
  })
  expect(tables.os2).toMatchObject({
    usWeightClass: 400,
    fsType: 1 << 2,
    fsSelection: (1 << 6) | (1 << 7),
    sTypoAscender: 880,
    sTypoDescender: -120,
    usWinAscent: 1100,
    usWinDescent: 300,
    sxHeight: 510,
    sCapHeight: 730,
    achVendID: 'KMK ',
    // Latin 1 and Traditional Chinese
    ulCodePageRange1: 1 | (1 << 20),
  })
  expect(tables.post).toMatchObject({
    underlinePosition: -140,
    underlineThickness: 60,
  })
})

it.each([
  ['Regular', {}, 'Round', 'Regular', 400, 0, 1 << 6],
  ['Bold', {}, 'Round', 'Bold', 700, 1, 1 << 5],
  ['BoldItalic', {}, 'Round', 'Bold Italic', 700, 3, (1 << 5) | 1],
  ['SemiBold', {}, 'Round SemiBold', 'Regular', 600, 0, 1 << 6],
  ['Light Italic', {}, 'Round Light', 'Italic', 300, 2, 1],
  ['Heavy', { isBold: true }, 'Round Heavy', 'Bold', 900, 1, 1 << 5],
  ['W3', { weightClass: 350 }, 'Round W3', 'Regular', 350, 0, 1 << 6],
  ['粗體', {}, 'Round', 'Bold', 700, 1, 1 << 5],
  ['標準', {}, 'Round', 'Regular', 400, 0, 1 << 6],
  ['中黑', { weightClass: 500 }, 'Round 中黑', 'Regular', 500, 0, 1 << 6],
])(
  'links the style %s',
  async (styleName, extra, family, linked, weight, macStyle, selection) => {
    const { names, tables } = await exportFont(
      { familyName: 'Round' },
      { styleName, ...extra }
    )
    expect(names.windows.fontFamily.en).toBe(family)
    expect(names.windows.fontSubfamily.en).toBe(linked)
    expect(names.windows.fullName.en).toBe(`Round ${styleName}`)
    if (family !== 'Round') {
      expect(names.windows.preferredFamily.en).toBe('Round')
      expect(names.windows.preferredSubfamily.en).toBe(styleName)
    }
    expect(tables.os2.usWeightClass).toBe(weight)
    expect(tables.os2.fsSelection).toBe(selection)
    expect(tables.head.macStyle).toBe(macStyle)
  }
)

it('reads back what it wrote', async () => {
  const { buffer } = await exportFont(INFO, { styleName: 'Light' })
  const { fontData } = await importBinaryFontFile(new File([buffer], 'a.otf'))
  expect(fontData.fontInfo).toMatchObject({
    familyName: 'Round',
    vendorID: 'KMK',
    versionMajor: 2,
    versionMinor: 5,
    customData: {
      ...INFO.customData,
      openTypeNameVersion: 'Version 2.005',
      openTypeOS2WeightClass: 300,
    },
  })
  const again = await exportFont(fontData.fontInfo!)
  const before = opentype.parse(buffer) as unknown as typeof again
  expect(again.names.windows).toEqual(before.names.windows)
  for (const table of ['os2', 'hhea', 'post']) {
    expect(again.tables[table]).toEqual(before.tables[table])
  }
})

it('leaves other names out when an instance has a family of its own', async () => {
  const { names } = await exportFont(INFO, { familyName: 'Other' })
  expect(names.windows.fontFamily).toEqual({ en: 'Other' })
})

it('leaves texts out that were emptied after the import', async () => {
  const texts = {
    description: { en: 'Former text', 'zh-TW': '舊的說明' },
    trademark: { en: 'Former mark' },
    copyright: { en: 'Former owner' },
  }
  const fontInfo: Partial<FontInfo> = {
    familyName: 'Round',
    openTypeNameRecords: { windows: texts },
    localizedNames: {
      ...texts,
      copyright: { en: 'Former owner', 'zh-TW': '新的權利人' },
    },
  }
  const { names } = await exportFont(fontInfo)
  expect(names.windows.description).toBeUndefined()
  expect(names.windows.trademark).toBeUndefined()
  expect(names.windows.copyright).toEqual({ 'zh-TW': '新的權利人' })
})

it('gives weights with Chinese names PostScript names of their own', async () => {
  const getName = async (styleName: string, weightClass: number) =>
    (await exportFont({ familyName: 'Round' }, { styleName, weightClass }))
      .names.windows.postScriptName.en
  expect(await getName('細體', 300)).toBe('Round-Light')
  expect(await getName('中黑', 500)).toBe('Round-Medium')
  expect(await getName('特黑', 950)).toBe('Round-W950')
})

it('keeps settings in the range of the font tables', async () => {
  const { tables } = await exportFont({
    versionMajor: 20261223,
    vendorID: '字體',
    customData: { openTypeOS2WinDescent: -120, openTypeOS2WeightClass: 0 },
  })
  expect(tables.os2).toMatchObject({
    usWinDescent: 120,
    usWeightClass: 400,
    achVendID: 'NONE',
  })
  expect(tables.head.fontRevision).toBeGreaterThan(32767)
})
