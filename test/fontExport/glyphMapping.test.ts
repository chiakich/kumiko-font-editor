import opentype from 'opentype.js'
import { expect, it } from 'vitest'
import type { GlyphData } from '@/domain'
import { isValidGlyphName } from '@/lib/openTypeFeatures/validationNames'
import { makeCmapTable } from '@/lib/fontFormats/cmapTable'
import {
  buildExportSfntBuffer,
  importBinaryFontFile,
} from '@/lib/fontFormats/fontBinaryFormat'

const makeGlyph = (id: string, unicodes: string[], width: number) =>
  ({
    id,
    name: id,
    unicodes,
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
        metrics: { width, lsb: 0, rsb: width },
      },
    },
  }) as GlyphData

const build = (glyphs: GlyphData[]) => {
  const font = opentype.parse(
    buildExportSfntBuffer({ fontData: { unitsPerEm: 1000 }, glyphs })
  )
  return {
    names: Array.from(
      { length: font.glyphs.length },
      (_, index) => font.glyphs.get(index).name
    ),
    nameOf: (character: string) => {
      const index = font.charToGlyphIndex(character)
      return index ? font.glyphs.get(index).name : null
    },
    font,
  }
}

it('keeps glyph 0 for characters the font lacks', () => {
  const { names, nameOf, font } = build([
    makeGlyph('A', ['0041'], 500),
    makeGlyph('B', ['0042'], 600),
  ])
  expect(names).toEqual(['.notdef', 'A', 'B'])
  expect(nameOf('A')).toBe('A')
  expect(nameOf('Z')).toBeNull()
  expect(font.glyphs.get(0).path.commands.length).toBeGreaterThan(0)
})

it('uses the .notdef of the project, wherever it is', () => {
  const { names, font } = build([
    makeGlyph('A', ['0041'], 500),
    makeGlyph('.notdef', [], 321),
  ])
  expect(names).toEqual(['.notdef', 'A'])
  expect(font.glyphs.get(0).advanceWidth).toBe(321)
})

it('writes every code point of a glyph', () => {
  const { nameOf } = build([
    makeGlyph('space', ['0020', '00A0'], 200),
    makeGlyph('uni6236', ['6236', '2F3E', '20001'], 1000),
    makeGlyph('null', ['0000', '000D'], 0),
  ])
  expect(['\u00a0', '戶', '⼾', '\u{20001}', '\r'].map(nameOf)).toEqual([
    'space',
    'uni6236',
    'uni6236',
    'uni6236',
    null,
  ])
})

it('gives a shared code point to the glyph it is the main one of', () => {
  const { nameOf } = build([
    makeGlyph('Delta', ['0394', '2206'], 600),
    makeGlyph('increment', ['2206'], 600),
    makeGlyph('Delta.copy', ['0394', '0395'], 600),
  ])
  expect(['Δ', '∆', 'Ε'].map(nameOf)).toEqual([
    'Delta',
    'increment',
    'Delta.copy',
  ])
})

it.each([
  ['in Unicode order', 13000, 1, 1],
  ['in another order', 13000, 7, 1],
  ['with gaps', 13000, 7, 2],
  ['more than the older table can hold', 40000, 7, 1],
])(
  'maps a large font: %s',
  (_, count, step, gap) => {
    const codePoints = Array.from(
      { length: count },
      (_, index) => 0x3400 + ((index * step) % count) * gap
    ).filter((codePoint) => codePoint < 0xd800 || codePoint > 0xdfff)
    const { font } = build(
      codePoints.map((codePoint) =>
        makeGlyph(
          `u${codePoint.toString(16)}`,
          [codePoint.toString(16).toUpperCase()],
          1000
        )
      )
    )
    const wrong = codePoints.filter(
      (codePoint, index) =>
        font.charToGlyphIndex(String.fromCodePoint(codePoint)) !== index + 1
    )
    expect(wrong).toEqual([])
  },
  60000
)

it('fills the older table as far as it goes', () => {
  const table = makeCmapTable(
    new Map(
      Array.from({ length: 40000 }, (_, index) => [
        0x3400 + index,
        1 + ((index * 7) % 40000),
      ])
    )
  )
  const view = new DataView(table.buffer)
  expect(view.getUint16(2)).toBe(2)
  const format4 = view.getUint32(8)
  expect(view.getUint16(format4)).toBe(4)
  expect(view.getUint16(format4 + 2)).toBeGreaterThan(60000)
  expect(view.getUint32(16)).toBe(format4 + view.getUint16(format4 + 2))
})

it('reads every code point back, the main one first', async () => {
  const buffer = buildExportSfntBuffer({
    fontData: { unitsPerEm: 1000 },
    glyphs: [
      makeGlyph('A', ['0041'], 500),
      makeGlyph('B', ['0043'], 500),
      makeGlyph('space', ['0020', '00A0'], 200),
      makeGlyph('door', ['6236', '2F3E'], 1000),
      makeGlyph('uni6236.name', ['2F3F'], 1000),
      makeGlyph('uni2F40', ['2F40', '652F'], 1000),
    ],
  })
  const { fontData } = await importBinaryFontFile(
    new File([buffer], 'font.otf')
  )
  expect(
    Object.values(fontData.glyphs).map(({ id, unicodes }) => [id, unicodes])
  ).toEqual([
    ['.notdef', []],
    ['A', ['0041']],
    ['B', ['0043']],
    ['space', ['0020', '00A0']],
    ['door', ['6236', '2F3E']],
    ['uni6236.name', ['2F3F']],
    ['uni2F40', ['2F40', '652F']],
  ])
})

const withHeight = (glyph: GlyphData, height: number): GlyphData => ({
  ...glyph,
  layers: {
    m: {
      ...glyph.layers.m,
      paths: [
        {
          id: 'p',
          closed: true,
          nodes: [
            [0, 0],
            [400, 0],
            [400, height],
          ].map(([x, y], index) => ({
            id: `n${index}`,
            x,
            y,
            kind: 'oncurve',
            segmentType: 'line',
          })),
        },
      ],
    },
  },
})

it('takes the heights of letters and the word space from their glyphs', () => {
  const { font } = build([
    makeGlyph('space', ['0020', '00A0'], 200),
    withHeight(makeGlyph('x', ['0078'], 500), 480),
    withHeight(makeGlyph('H', ['0048'], 700), 690),
    withHeight(makeGlyph('tall', ['4E00'], 1000), 900),
  ])
  const { sxHeight, sCapHeight, usBreakChar } = font.tables.os2
  expect({ sxHeight, sCapHeight, usBreakChar }).toEqual({
    sxHeight: 480,
    sCapHeight: 690,
    usBreakChar: 0x20,
  })
})

it('keeps the glyph 0 of a font imported without glyph names', () => {
  const { names } = build([
    makeGlyph('glyph-0', [], 600),
    makeGlyph('A', ['0041'], 500),
  ])
  expect(names).toHaveLength(2)
})

it('gives every imported glyph a name that features can use', async () => {
  const glyphs = [
    'glyph0',
    'alef;',
    'alef_',
    'alef_.1',
    '1.sups',
    'a-b',
    '永',
  ].map(
    (name, index) =>
      new opentype.Glyph({
        name,
        unicode: index ? 0x40 + index : undefined,
        advanceWidth: 500,
        path: new opentype.Path(),
      })
  )
  const buffer = new opentype.Font({
    familyName: 'Names',
    styleName: 'Regular',
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    glyphs,
  }).toArrayBuffer()
  const { fontData } = await importBinaryFontFile(new File([buffer], 'n.otf'))
  expect(fontData.glyphOrder?.slice(0, 6)).toEqual([
    '.notdef',
    'alef_',
    'alef_.2',
    // Keeps its own name, which masters are matched by.
    'alef_.1',
    '_1.sups',
    'a-b',
  ])
  for (const id of fontData.glyphOrder!) expect(isValidGlyphName(id)).toBe(true)
})

it.each([
  [0, 0],
  [880, -120],
  [880, 120],
])('exports the line metrics %i and %i', (ascender, descender) => {
  const font = opentype.parse(
    buildExportSfntBuffer({
      fontData: {
        unitsPerEm: 1000,
        lineMetricsHorizontalLayout: {
          ascender: { value: ascender },
          descender: { value: descender },
        },
      },
      glyphs: [makeGlyph('A', ['0041'], 500)],
    })
  )
  expect([font.ascender, font.descender]).toEqual([ascender, descender && -120])
})
