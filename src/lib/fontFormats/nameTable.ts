import opentype from 'opentype.js'
import { readFontTables } from '@/lib/fontFormats/cmapTable'

export type FontNames = Record<string, Record<string, string>>

interface NameRecord {
  // platform, encoding, language, name
  ids: number[]
  text: Uint8Array
}

const WINDOWS = 3
const FIRST_FONT_SPECIFIC_NAME = 256
const TYPOGRAPHIC_NAMES = [16, 17]

const readNameRecords = (table: Uint8Array): NameRecord[] => {
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength)
  const storage = view.getUint16(4)
  return Array.from({ length: view.getUint16(2) }, (_, index) => {
    const at = 6 + index * 12
    const start = storage + view.getUint16(at + 10)
    return {
      ids: [0, 2, 4, 6].map((offset) => view.getUint16(at + offset)),
      text: table.slice(start, start + view.getUint16(at + 8)),
    }
  })
}

const writeNameRecords = (unsorted: NameRecord[]) => {
  const records = unsorted.toSorted(({ ids: left }, { ids: right }) => {
    const at = left.findIndex((id, index) => id !== right[index])
    return at < 0 ? 0 : left[at] - right[at]
  })
  const offsets = new Map<string, number>()
  const texts: Uint8Array[] = []
  let size = 0
  const storage = 6 + records.length * 12
  const header = new DataView(new ArrayBuffer(storage))
  header.setUint16(2, records.length)
  header.setUint16(4, storage)
  records.forEach(({ ids, text }, index) => {
    const key = text.join()
    if (!offsets.has(key)) {
      offsets.set(key, size)
      texts.push(text)
      size += text.length
    }
    ;[...ids, text.length, offsets.get(key)!].forEach((value, field) =>
      header.setUint16(6 + index * 12 + field * 2, value)
    )
  })
  const table = new Uint8Array(storage + size)
  table.set(new Uint8Array(header.buffer))
  let offset = storage
  for (const text of texts) {
    table.set(text, offset)
    offset += text.length
  }
  return table
}

// Names of features, axes and instances in the former table are kept.
export const makeNameTable = (names: FontNames, former?: Uint8Array) => {
  // opentype.js knows the languages. It fills in names that were not asked for,
  // and Mac ones, which cannot be in every language.
  const font = new opentype.Font({
    familyName: 'Names',
    styleName: 'Regular',
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    glyphs: [
      new opentype.Glyph({
        name: '.notdef',
        advanceWidth: 0,
        path: new opentype.Path(),
      }),
    ],
  })
  Object.assign(font, { names: { windows: { ...names } } })
  const made = readNameRecords(
    readFontTables(font.toArrayBuffer()).get('name')!
  ).filter(
    ({ ids: [platform, , , name] }) =>
      platform === WINDOWS &&
      (names.preferredFamily || !TYPOGRAPHIC_NAMES.includes(name))
  )
  const kept = former
    ? readNameRecords(former).filter(
        ({ ids }) => ids[3] >= FIRST_FONT_SPECIFIC_NAME
      )
    : []
  return writeNameRecords([...made, ...kept])
}
