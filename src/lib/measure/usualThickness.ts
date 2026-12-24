import type { Ink } from '@/lib/measure/ink'
import { listSides, type StrokeWay } from '@/lib/measure/measureInk'

// Null where there is too little to tell.
export type Thickness = Record<StrokeWay, number | null>

// Shorter pieces of outline are mostly serifs and joins.
const MIN_SIDE = 0.03
const MIN_CHARACTERS = 5
// Brush faces have too few level or upright strokes to speak of a usual one.
const MIN_SHARE = 0.4

// In 32 installed Chinese and Japanese fonts at most one place in 200 of their
// own characters is beyond this.
const THIN = 0.6
const THICK = 1.5
// Where level strokes are thin, the thick foot of 辶 or 乚 is level as well.
const AS_THE_OTHER_WAY = 1.3

const medianOf = (items: Array<{ size: number; length: number }>) => {
  const sorted = [...items].sort((a, b) => a.size - b.size)
  const half = sorted.reduce((sum, { length }) => sum + length, 0) / 2
  let sum = 0
  return sorted.find(({ length }) => (sum += length) >= half)?.size ?? null
}

export const measureGlyphThickness = (
  ink: Ink,
  unitsPerEm: number
): Thickness => {
  const sides = listSides(ink, unitsPerEm * MIN_SIDE)
  const read = (wanted: StrokeWay) =>
    medianOf(sides.filter(({ way }) => way === wanted))
  return { level: read('level'), upright: read('upright') }
}

export const findUsualThickness = (glyphs: Thickness[]): Thickness => {
  const read = (way: StrokeWay) => {
    const sizes = glyphs.flatMap((glyph) => glyph[way] ?? [])
    const isEnough =
      sizes.length >= Math.max(MIN_CHARACTERS, glyphs.length * MIN_SHARE)
    return isEnough
      ? sizes.sort((a, b) => a - b)[Math.floor(sizes.length / 2)]!
      : null
  }
  return { level: read('level'), upright: read('upright') }
}

export const judgeThickness = (
  size: number,
  way: StrokeWay,
  usual: Thickness
): 'thin' | 'thick' | null => {
  const own = usual[way]
  if (own === null) return null
  const other = usual[way === 'level' ? 'upright' : 'level'] ?? 0
  if (size < own * THIN) return 'thin'
  return size > Math.max(own * THICK, other * AS_THE_OTHER_WAY) ? 'thick' : null
}
