import type opentype from 'opentype.js'
import { readFontTables, withFontTables } from '@/lib/fontFormats/cmapTable'
import {
  getQuadraticControls,
  type Point,
} from '@/lib/fontFormats/cubicToQuadratic'
import { GLYPH_NAMES_TABLE } from '@/lib/openTypeFeatures/glyphNamesTable'

interface OutlinePoint extends Point {
  onCurve: boolean
}

export interface TrueTypeOutline {
  advance: number
  contours: OutlinePoint[][]
  xMin: number
  yMin: number
  xMax: number
  yMax: number
}

// The part of an em that curves may move, as in fontmake.
const MAX_DISTANCE = 0.001

const FLAG = { onCurve: 1, xShort: 2, yShort: 4, repeat: 8, x: 16, y: 32 }

const round = ({ x, y, onCurve }: OutlinePoint): OutlinePoint => ({
  x: Math.round(x),
  y: Math.round(y),
  onCurve,
})

const isImplied = (points: OutlinePoint[], index: number) => {
  const point = points[index]
  const before = points[(index || points.length) - 1]
  const after = points[(index + 1) % points.length]
  if (!point.onCurve || before.onCurve || after.onCurve) return false
  const [from, to] = [round(before), round(after)]
  return point.x * 2 === from.x + to.x && point.y * 2 === from.y + to.y
}

const listContours = (
  commands: opentype.PathCommand[],
  distance: number
): OutlinePoint[][] => {
  const contours: OutlinePoint[][] = []
  let points: OutlinePoint[] = []
  for (const command of commands) {
    if (command.type === 'Z') continue
    const end = { x: command.x, y: command.y, onCurve: true }
    if (command.type === 'M') {
      points = [end]
      contours.push(points)
      continue
    }
    if (command.type === 'Q') {
      points.push({ x: command.x1, y: command.y1, onCurve: false })
    } else if (command.type === 'C') {
      getQuadraticControls(
        [
          points[points.length - 1],
          { x: command.x1, y: command.y1 },
          { x: command.x2, y: command.y2 },
          end,
        ],
        distance
      ).forEach((control) => points.push({ ...control, onCurve: false }))
    }
    points.push(end)
  }
  return contours.flatMap((contour) => {
    const [first] = contour
    const last = contour[contour.length - 1]
    const open =
      contour.length > 1 && first.x === last.x && first.y === last.y
        ? contour.slice(0, -1)
        : contour
    const kept = open.filter((_, index) => !isImplied(open, index)).map(round)
    return kept.length > 2 ? [kept] : []
  })
}

const getArea = (points: Point[]) =>
  points.reduce((sum, { x, y }, index) => {
    const next = points[(index + 1) % points.length]
    return sum + x * next.y - next.x * y
  }, 0)

const least = (values: number[]) =>
  values.reduce((left, right) => Math.min(left, right), values[0] ?? 0)
const most = (values: number[]) =>
  values.reduce((left, right) => Math.max(left, right), values[0] ?? 0)

export const makeTrueTypeOutline = (
  glyph: opentype.Glyph,
  unitsPerEm: number
): TrueTypeOutline => {
  const drawn = listContours(
    (glyph.path as opentype.Path).commands,
    unitsPerEm * MAX_DISTANCE
  )
  // TrueType fills shapes that run clockwise.
  const isBackwards =
    drawn.reduce((sum, contour) => sum + getArea(contour), 0) > 0
  const contours = isBackwards
    ? drawn.map(([first, ...rest]) => [first, ...rest.reverse()])
    : drawn
  const points = contours.flat()
  const xs = points.map(({ x }) => x)
  const ys = points.map(({ y }) => y)
  return {
    advance: Math.round(glyph.advanceWidth ?? 0),
    contours,
    xMin: least(xs),
    yMin: least(ys),
    xMax: most(xs),
    yMax: most(ys),
  }
}

const uint16 = (value: number) => [(value >> 8) & 0xff, value & 0xff]

const encodeGlyph = (outline: TrueTypeOutline): number[] => {
  const { contours } = outline
  if (contours.length === 0) return []
  const flags: number[] = []
  const xs: number[] = []
  const ys: number[] = []
  let previous: Point = { x: 0, y: 0 }
  const encode = (
    delta: number,
    bytes: number[],
    isShort: number,
    sameOrPositive: number
  ) => {
    if (delta === 0) return sameOrPositive
    if (Math.abs(delta) > 0xff) {
      bytes.push(...uint16(delta))
      return 0
    }
    bytes.push(Math.abs(delta))
    return delta > 0 ? isShort | sameOrPositive : isShort
  }
  for (const point of contours.flat()) {
    flags.push(
      (point.onCurve ? FLAG.onCurve : 0) |
        encode(point.x - previous.x, xs, FLAG.xShort, FLAG.x) |
        encode(point.y - previous.y, ys, FLAG.yShort, FLAG.y)
    )
    previous = point
  }
  const packed: number[] = []
  for (let index = 0; index < flags.length; ) {
    let count = 1
    while (count < 256 && flags[index + count] === flags[index]) count += 1
    if (count > 2) packed.push(flags[index] | FLAG.repeat, count - 1)
    else packed.push(...flags.slice(index, index + count))
    index += count
  }
  let end = -1
  const ends = contours.flatMap((contour) => {
    end += contour.length
    return uint16(end)
  })
  const bytes = [
    ...uint16(contours.length),
    ...[outline.xMin, outline.yMin, outline.xMax, outline.yMax].flatMap(uint16),
    ...ends,
    ...uint16(0),
  ]
  for (const part of [packed, xs, ys]) {
    for (const byte of part) bytes.push(byte)
  }
  while (bytes.length % 4 > 0) bytes.push(0)
  return bytes
}

const makeGlyphTables = (outlines: TrueTypeOutline[]) => {
  const encoded = outlines.map(encodeGlyph)
  const glyf = new Uint8Array(
    encoded.reduce((size, bytes) => size + bytes.length, 0)
  )
  const loca = new DataView(new ArrayBuffer((outlines.length + 1) * 4))
  let offset = 0
  encoded.forEach((bytes, index) => {
    glyf.set(bytes, offset)
    offset += bytes.length
    loca.setUint32((index + 1) * 4, offset)
  })
  const hmtx = new DataView(new ArrayBuffer(outlines.length * 4))
  outlines.forEach(({ advance, xMin }, index) => {
    hmtx.setUint16(index * 4, advance)
    hmtx.setInt16(index * 4 + 2, xMin)
  })
  return {
    glyf,
    loca: new Uint8Array(loca.buffer),
    hmtx: new Uint8Array(hmtx.buffer),
  }
}

const makeMaxpTable = (outlines: TrueTypeOutline[]) => {
  const maxp = new DataView(new ArrayBuffer(32))
  maxp.setUint32(0, 0x00010000)
  maxp.setUint16(4, outlines.length)
  maxp.setUint16(
    6,
    most(outlines.map(({ contours }) => contours.flat().length))
  )
  maxp.setUint16(8, most(outlines.map(({ contours }) => contours.length)))
  maxp.setUint16(14, 1)
  return new Uint8Array(maxp.buffer)
}

const POST_HEADER_SIZE = 32
const MAC_GLYPH_COUNT = 258
const MAX_POST_NAMES = 0x10000 - MAC_GLYPH_COUNT

const toPostNames = (names: string[]) => {
  const used = new Set(names)
  return names.map((name, index) => {
    if (/^[!-~]{1,255}$/.test(name)) return name
    let plain = `glyph${String(index).padStart(5, '0')}`
    while (used.has(plain)) plain += '_'
    used.add(plain)
    return plain
  })
}

const makePostTable = (post: Uint8Array, names: string[]) => {
  if (names.length > MAX_POST_NAMES) return post
  const bytes = [...post.subarray(0, POST_HEADER_SIZE), ...uint16(names.length)]
  bytes.splice(0, 4, 0, 2, 0, 0)
  names.forEach((_, index) => bytes.push(...uint16(MAC_GLYPH_COUNT + index)))
  for (const name of toPostNames(names)) {
    bytes.push(name.length)
    for (let at = 0; at < name.length; at += 1) bytes.push(name.charCodeAt(at))
  }
  return Uint8Array.from(bytes)
}

// Smooths the edges at every size, as there are no instructions.
const GASP = Uint8Array.from([0, 1, 0, 1, 0xff, 0xff, 0, 0x0f])

const TRUETYPE = Uint8Array.from([0, 1, 0, 0])

export const toTrueTypeFont = (
  font: ArrayBuffer,
  outlines: TrueTypeOutline[],
  names: string[]
) => {
  const tables = readFontTables(font)
  const edit = (tag: string) => {
    const bytes = tables.get(tag)!.slice()
    return { bytes, view: new DataView(bytes.buffer) }
  }
  const inked = outlines.filter(({ contours }) => contours.length > 0)
  const head = edit('head')
  head.view.setInt16(36, least(inked.map(({ xMin }) => xMin)))
  head.view.setInt16(38, least(inked.map(({ yMin }) => yMin)))
  head.view.setInt16(40, most(inked.map(({ xMax }) => xMax)))
  head.view.setInt16(42, most(inked.map(({ yMax }) => yMax)))
  head.view.setInt16(50, 1)

  const hhea = edit('hhea')
  hhea.view.setUint16(10, most(outlines.map(({ advance }) => advance)))
  hhea.view.setInt16(12, least(inked.map(({ xMin }) => xMin)))
  hhea.view.setInt16(
    14,
    least(inked.map(({ advance, xMax }) => advance - xMax))
  )
  hhea.view.setInt16(16, most(inked.map(({ xMax }) => xMax)))
  hhea.view.setUint16(34, outlines.length)

  return withFontTables(TRUETYPE, font, {
    ...makeGlyphTables(outlines),
    head: head.bytes,
    hhea: hhea.bytes,
    maxp: makeMaxpTable(outlines),
    post: makePostTable(tables.get('post')!, names),
    gasp: GASP,
    'CFF ': undefined,
    [GLYPH_NAMES_TABLE]: new TextEncoder().encode(names.join('\n')),
  })
}
