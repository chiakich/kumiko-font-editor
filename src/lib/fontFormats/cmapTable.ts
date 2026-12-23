// opentype.js needs 8 bytes for nearly every character of a CJK font whose
// glyphs are not in Unicode order. Its table then outgrows the 64 KB a format 4
// subtable can have, and the font does not load.

interface Run {
  start: number
  end: number
  // Glyph index of the first code point; the others follow it.
  glyph: number
}

interface Segment {
  start: number
  end: number
  runs: Run[]
}

// The table ends with an entry for 0xffff, which is not a character.
const MAX_BMP = 0xfffe
const MAX_FORMAT_4_LENGTH = 0xffff
const FORMAT_4_HEADER = 16
const SEGMENT_SIZE = 8
// The segment that no longer fits is left out whole, so none may be large.
const MAX_JOINED_SIZE = 0x1000

const listRuns = (glyphByCodePoint: ReadonlyMap<number, number>) => {
  const runs: Run[] = []
  const entries = [...glyphByCodePoint].sort(([left], [right]) => left - right)
  for (const [codePoint, glyph] of entries) {
    const last = runs.at(-1)
    if (
      last &&
      last.end + 1 === codePoint &&
      last.glyph + codePoint - last.start === glyph
    ) {
      last.end = codePoint
    } else {
      runs.push({ start: codePoint, end: codePoint, glyph })
    }
  }
  return runs
}

const sizeOf = ({ start, end, runs }: Segment) =>
  SEGMENT_SIZE + (runs.length > 1 ? (end - start + 1) * 2 : 0)

const listSegments = (runs: Run[]) => {
  const segments: Segment[] = []
  for (const run of runs) {
    const { start, end } = run
    const last = segments.at(-1)
    const joinedSize = last
      ? SEGMENT_SIZE + (end - last.start + 1) * 2
      : Infinity
    if (
      last &&
      joinedSize <= MAX_JOINED_SIZE &&
      joinedSize < sizeOf(last) + SEGMENT_SIZE
    ) {
      last.end = end
      last.runs.push(run)
    } else {
      segments.push({ start, end, runs: [run] })
    }
  }
  return segments
}

const makeFormat4 = (runs: Run[]) => {
  const segments: Segment[] = []
  let length = FORMAT_4_HEADER + SEGMENT_SIZE
  let isComplete = true
  for (const segment of listSegments(runs)) {
    length += sizeOf(segment)
    if (length > MAX_FORMAT_4_LENGTH) {
      length -= sizeOf(segment)
      isComplete = false
      break
    }
    segments.push(segment)
  }
  const count = segments.length + 1
  const view = new DataView(new ArrayBuffer(length))
  const entrySelector = Math.floor(Math.log2(count))
  const searchRange = 2 * 2 ** entrySelector
  ;[
    4,
    length,
    0,
    count * 2,
    searchRange,
    entrySelector,
    count * 2 - searchRange,
  ].forEach((value, index) => view.setUint16(index * 2, value))
  const ends = 14
  const starts = ends + count * 2 + 2
  const deltas = starts + count * 2
  const offsets = deltas + count * 2
  let glyphs = offsets + count * 2
  segments.forEach(({ start, end, runs: segmentRuns }, index) => {
    view.setUint16(ends + index * 2, end)
    view.setUint16(starts + index * 2, start)
    if (segmentRuns.length === 1) {
      view.setUint16(
        deltas + index * 2,
        (segmentRuns[0].glyph - start) & 0xffff
      )
      return
    }
    view.setUint16(offsets + index * 2, glyphs - (offsets + index * 2))
    for (const run of segmentRuns) {
      for (let codePoint = run.start; codePoint <= run.end; codePoint += 1) {
        view.setUint16(
          glyphs + (codePoint - start) * 2,
          run.glyph + codePoint - run.start
        )
      }
    }
    glyphs += (end - start + 1) * 2
  })
  view.setUint16(ends + segments.length * 2, 0xffff)
  view.setUint16(starts + segments.length * 2, 0xffff)
  view.setUint16(deltas + segments.length * 2, 1)
  return { bytes: new Uint8Array(view.buffer), isComplete }
}

const makeFormat12 = (runs: Run[]) => {
  const view = new DataView(new ArrayBuffer(16 + runs.length * 12))
  view.setUint16(0, 12)
  view.setUint32(4, view.byteLength)
  view.setUint32(12, runs.length)
  runs.forEach(({ start, end, glyph }, index) => {
    view.setUint32(16 + index * 12, start)
    view.setUint32(20 + index * 12, end)
    view.setUint32(24 + index * 12, glyph)
  })
  return new Uint8Array(view.buffer)
}

export const makeCmapTable = (
  glyphByCodePoint: ReadonlyMap<number, number>
) => {
  const isBmp = ([codePoint]: [number, number]) => codePoint <= MAX_BMP
  const format4 = makeFormat4(
    listRuns(new Map([...glyphByCodePoint].filter(isBmp)))
  )
  const needsFormat12 =
    !format4.isComplete ||
    [...glyphByCodePoint.keys()].some((codePoint) => codePoint > 0xffff)
  const subtables = [
    { encoding: 1, bytes: format4.bytes },
    ...(needsFormat12
      ? [{ encoding: 10, bytes: makeFormat12(listRuns(glyphByCodePoint)) }]
      : []),
  ]
  const header = 4 + subtables.length * 8
  const table = new Uint8Array(
    subtables.reduce((size, { bytes }) => size + bytes.length, header)
  )
  const view = new DataView(table.buffer)
  view.setUint16(2, subtables.length)
  let offset = header
  subtables.forEach(({ encoding, bytes }, index) => {
    view.setUint16(4 + index * 8, 3)
    view.setUint16(6 + index * 8, encoding)
    view.setUint32(8 + index * 8, offset)
    table.set(bytes, offset)
    offset += bytes.length
  })
  return table
}

const checksum = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const whole = bytes.length - (bytes.length % 4)
  let sum = 0
  for (let offset = 0; offset < whole; offset += 4) {
    sum = (sum + view.getUint32(offset)) >>> 0
  }
  for (let offset = whole; offset < bytes.length; offset += 1) {
    sum = (sum + bytes[offset] * 2 ** (24 - (offset - whole) * 8)) >>> 0
  }
  return sum
}

const HEADER_SIZE = 12
const RECORD_SIZE = 16

export const readFontTables = (font: ArrayBuffer): Map<string, Uint8Array> => {
  const view = new DataView(font)
  return new Map(
    Array.from({ length: view.getUint16(4) }, (_, index) => {
      const at = HEADER_SIZE + index * RECORD_SIZE
      return [
        String.fromCharCode(...new Uint8Array(font, at, 4)),
        new Uint8Array(font, view.getUint32(at + 8), view.getUint32(at + 12)),
      ] as const
    })
  )
}

const makeFont = (signature: Uint8Array, unsorted: Map<string, Uint8Array>) => {
  const tables = [...unsorted]
    .map(([tag, bytes]) => ({ tag, bytes }))
    .sort((left, right) => (left.tag < right.tag ? -1 : 1))
  const padded = (length: number) => (length + 3) & ~3
  const header = HEADER_SIZE + tables.length * RECORD_SIZE
  const output = new Uint8Array(
    tables.reduce((size, { bytes }) => size + padded(bytes.length), header)
  )
  output.set(signature)
  const view = new DataView(output.buffer)
  const selector = Math.floor(Math.log2(tables.length))
  view.setUint16(4, tables.length)
  view.setUint16(6, 2 ** selector * RECORD_SIZE)
  view.setUint16(8, selector)
  view.setUint16(10, (tables.length - 2 ** selector) * RECORD_SIZE)
  let offset = header
  let head = 0
  tables.forEach(({ tag, bytes }, index) => {
    const at = HEADER_SIZE + index * RECORD_SIZE
    output.set(bytes, offset)
    if (tag === 'head') {
      head = offset
      view.setUint32(head + 8, 0)
    }
    for (let letter = 0; letter < 4; letter += 1) {
      view.setUint8(at + letter, tag.charCodeAt(letter))
    }
    view.setUint32(
      at + 4,
      checksum(output.subarray(offset, offset + padded(bytes.length)))
    )
    view.setUint32(at + 8, offset)
    view.setUint32(at + 12, bytes.length)
    offset += padded(bytes.length)
  })
  view.setUint32(head + 8, (0xb1b0afba - checksum(output)) >>> 0)
  return output.buffer
}

// Tables without data are left out.
export const withFontTables = (
  signature: Uint8Array,
  font: ArrayBuffer,
  changes: Record<string, Uint8Array | undefined>
): ArrayBuffer => {
  const tables = readFontTables(font)
  for (const [tag, bytes] of Object.entries(changes)) {
    if (bytes) tables.set(tag, bytes)
    else tables.delete(tag)
  }
  return makeFont(signature, tables)
}

export const replaceFontTables = (
  font: ArrayBuffer,
  changes: Record<string, Uint8Array | undefined>
) => withFontTables(new Uint8Array(font, 0, 4), font, changes)

const inflate = async (woff: ArrayBuffer, offset: number, length: number) =>
  new Uint8Array(
    await new Response(
      new Blob([new Uint8Array(woff, offset, length)])
        .stream()
        .pipeThrough(new DecompressionStream('deflate'))
    ).arrayBuffer()
  )

const WOFF_HEADER_SIZE = 44
const WOFF_RECORD_SIZE = 20

export const unpackWoff = async (woff: ArrayBuffer) => {
  const view = new DataView(woff)
  const tables = await Promise.all(
    Array.from({ length: view.getUint16(12) }, async (_, index) => {
      const at = WOFF_HEADER_SIZE + index * WOFF_RECORD_SIZE
      const offset = view.getUint32(at + 4)
      const length = view.getUint32(at + 8)
      return [
        String.fromCharCode(...new Uint8Array(woff, at, 4)),
        length < view.getUint32(at + 12)
          ? await inflate(woff, offset, length)
          : new Uint8Array(woff, offset, length),
      ] as const
    })
  )
  const byTag = new Map(tables)
  // Our own files said TrueType whatever they had.
  const signature = byTag.has('CFF ')
    ? new TextEncoder().encode('OTTO')
    : new Uint8Array(woff, 4, 4)
  return makeFont(signature, byTag)
}
