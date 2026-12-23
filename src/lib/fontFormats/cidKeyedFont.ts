import { readFontTables, replaceFontTables } from '@/lib/fontFormats/cmapTable'
import { GLYPH_NAMES_TABLE } from '@/lib/openTypeFeatures/glyphNamesTable'

export const MAX_FONT_GLYPHS = 0xffff

// A CFF table numbers its strings up to 64999, and names of the font take a few.
const MAX_CFF_GLYPH_NAMES = 64_500

const OPERATOR = {
  charset: 15,
  encoding: 16,
  charStrings: 17,
  private: 18,
  ros: 0x0c1e,
  cidCount: 0x0c22,
  fdArray: 0x0c24,
  fdSelect: 0x0c25,
}

const REPLACED_OPERATORS = new Set([
  OPERATOR.charset,
  OPERATOR.encoding,
  OPERATOR.charStrings,
  OPERATOR.private,
])

const STANDARD_STRING_COUNT = 391

export const needsCidKeys = (glyphCount: number) =>
  glyphCount > MAX_CFF_GLYPH_NAMES

const uint16 = (value: number) => [value >> 8, value & 0xff]

const concat = (parts: ArrayLike<number>[]) => {
  const bytes = new Uint8Array(
    parts.reduce((size, part) => size + part.length, 0)
  )
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.length
  }
  return bytes
}

const readIndex = (cff: Uint8Array, start: number) => {
  const count = (cff[start] << 8) | cff[start + 1]
  if (count === 0) return { items: [], end: start + 2 }
  const size = cff[start + 2]
  const offsetAt = (index: number) => {
    let value = 0
    for (let byte = 0; byte < size; byte += 1) {
      value = value * 256 + cff[start + 3 + index * size + byte]
    }
    return value
  }
  const base = start + 2 + (count + 1) * size
  return {
    // Outlines are only copied as a whole, so their offsets are not read.
    get items() {
      return Array.from({ length: count }, (_, index) =>
        cff.subarray(base + offsetAt(index), base + offsetAt(index + 1))
      )
    },
    end: base + offsetAt(count),
  }
}

const makeIndex = (items: ArrayLike<number>[]) => {
  let offset = 1
  const offsets = [offset, ...items.map((item) => (offset += item.length))]
  return concat([
    [...uint16(items.length), 4],
    offsets.flatMap((value) => [
      ...uint16(value >>> 16),
      ...uint16(value & 0xffff),
    ]),
    ...items,
  ])
}

const readDict = (dict: Uint8Array) => {
  const entries: Array<{
    operator: number
    values: number[]
    bytes: Uint8Array
  }> = []
  let start = 0
  let at = 0
  let values: number[] = []
  while (at < dict.length) {
    const first = dict[at]
    if (first <= 21) {
      const isLong = first === 12
      const operator = isLong ? (first << 8) | dict[at + 1] : first
      at += isLong ? 2 : 1
      entries.push({ operator, values, bytes: dict.subarray(start, at) })
      start = at
      values = []
    } else if (first === 28) {
      values.push(((dict[at + 1] << 24) >> 16) | dict[at + 2])
      at += 3
    } else if (first === 29) {
      values.push(
        (dict[at + 1] << 24) |
          (dict[at + 2] << 16) |
          (dict[at + 3] << 8) |
          dict[at + 4]
      )
      at += 5
    } else if (first === 30) {
      at += 1
      while ((dict[at] & 0x0f) !== 0x0f) at += 1
      at += 1
      values.push(NaN)
    } else if (first <= 246) {
      values.push(first - 139)
      at += 1
    } else {
      values.push(
        first <= 250
          ? (first - 247) * 256 + dict[at + 1] + 108
          : -(first - 251) * 256 - dict[at + 1] - 108
      )
      at += 2
    }
  }
  return entries
}

// Numbers have the same size whatever their value, as offsets depend on it.
const makeEntry = (operator: number, values: number[]) => [
  ...values.flatMap((value) => [
    29,
    ...uint16(value >>> 16),
    ...uint16(value & 0xffff),
  ]),
  ...(operator > 0xff ? uint16(operator) : [operator]),
]

const toAscii = (text: string) =>
  Array.from(text, (character) => character.charCodeAt(0))

const makeCidKeyedCff = (cff: Uint8Array, glyphCount: number) => {
  const fontNames = readIndex(cff, cff[2])
  const topDicts = readIndex(cff, fontNames.end)
  const strings = readIndex(cff, topDicts.end)
  const globalSubrs = readIndex(cff, strings.end)
  const entries = readDict(topDicts.items[0])
  const valuesOf = (operator: number) =>
    entries.find((entry) => entry.operator === operator)!.values

  const [charStringsStart] = valuesOf(OPERATOR.charStrings)
  const [privateSize, privateStart] = valuesOf(OPERATOR.private)
  const stringItems = strings.items
  const registry = STANDARD_STRING_COUNT + stringItems.length
  const stringIndex = makeIndex([
    ...stringItems,
    toAscii('Adobe'),
    toAscii('Identity'),
  ])
  const kept = entries.filter(
    ({ operator }) => !REPLACED_OPERATORS.has(operator)
  )

  const charset = [2, ...uint16(1), ...uint16(glyphCount - 2)]
  const fdSelect = [3, ...uint16(1), ...uint16(0), 0, ...uint16(glyphCount)]
  const charStrings = cff.subarray(
    charStringsStart,
    readIndex(cff, charStringsStart).end
  )
  const privateDict = cff.subarray(privateStart, privateStart + privateSize)

  const makeStart = (offsets: {
    charset: number
    fdSelect: number
    charStrings: number
    fdArray: number
  }) =>
    concat([
      cff.subarray(0, fontNames.end),
      makeIndex([
        concat([
          makeEntry(OPERATOR.ros, [registry, registry + 1, 0]),
          ...kept.map(({ bytes }) => bytes),
          makeEntry(OPERATOR.cidCount, [glyphCount]),
          makeEntry(OPERATOR.charset, [offsets.charset]),
          makeEntry(OPERATOR.charStrings, [offsets.charStrings]),
          makeEntry(OPERATOR.fdArray, [offsets.fdArray]),
          makeEntry(OPERATOR.fdSelect, [offsets.fdSelect]),
        ]),
      ]),
      stringIndex,
      cff.subarray(strings.end, globalSubrs.end),
    ])

  const charsetStart = makeStart({
    charset: 0,
    fdSelect: 0,
    charStrings: 0,
    fdArray: 0,
  }).length
  const fdSelectStart = charsetStart + charset.length
  const newCharStringsStart = fdSelectStart + fdSelect.length
  const fdArrayStart = newCharStringsStart + charStrings.length
  const makeFdArray = (offset: number) =>
    makeIndex([makeEntry(OPERATOR.private, [privateSize, offset])])
  return concat([
    makeStart({
      charset: charsetStart,
      fdSelect: fdSelectStart,
      charStrings: newCharStringsStart,
      fdArray: fdArrayStart,
    }),
    charset,
    fdSelect,
    charStrings,
    makeFdArray(fdArrayStart + makeFdArray(0).length),
    privateDict,
  ])
}

// Compiling features and the preview need the names, so they stay with the font
// until it is finished.
export const toCidKeyedFont = (font: ArrayBuffer, names: string[]) =>
  replaceFontTables(font, {
    'CFF ': makeCidKeyedCff(readFontTables(font).get('CFF ')!, names.length),
    [GLYPH_NAMES_TABLE]: new TextEncoder().encode(names.join('\n')),
  })

export const withoutGlyphNames = (font: ArrayBuffer) =>
  replaceFontTables(font, { [GLYPH_NAMES_TABLE]: undefined })
