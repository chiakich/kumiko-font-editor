import type { Ink } from '@/lib/measure/ink'
import {
  isSwelling,
  listSides,
  measureRoom,
  type Side,
  type StrokeThickness,
  type StrokeWay,
} from '@/lib/measure/measureInk'

// Null where there is too little to tell.
export interface UsualThickness extends Record<StrokeWay, number | null> {
  // Whether the strokes are alike enough to say that one is not as usual.
  isEven: boolean
}

export interface SampledCharacter {
  ink: Ink
  sides: Side[]
}

// Shorter pieces of outline are mostly serifs and joins.
const MIN_SIDE = 0.03
const MIN_CHARACTERS = 5
// Brush faces have too few level or upright strokes to speak of a usual one, or
// they differ a lot.
const MIN_SHARE = 0.4
const SPREAD = { from: 0.2, to: 0.8, most: 1.5 }
// A finished font is not to be marked, so these may not be marked either.
const MAX_MARKED = 1

// Measured with 47 installed fonts, see docs/measure-strokes.md.
const THIN = 0.55
const THICK = 1.6
// Where level strokes are thin, the thick foot of 辶 or 乚 is level as well.
const AS_THE_OTHER_WAY = 1.4
// Strokes are drawn thinner on purpose where they are close together. All in
// usual thicknesses.
const MIN_ROOM = { narrower: 0.3, wider: 0.7 }
// The hook of a stroke is thinner too, but short.
const MIN_THIN_LENGTH = 2

export const sampleCharacter = (
  ink: Ink,
  unitsPerEm: number
): SampledCharacter => ({ ink, sides: listSides(ink, unitsPerEm * MIN_SIDE) })

const findCommonSize = (sides: Side[]) => {
  const sorted = [...sides].sort((a, b) => a.stroke.size - b.stroke.size)
  const half = sorted.reduce((sum, { length }) => sum + length, 0) / 2
  let sum = 0
  return (
    sorted.find(({ length }) => (sum += length) >= half)?.stroke.size ?? null
  )
}

export const judgeThickness = (
  ink: Ink,
  stroke: StrokeThickness,
  usual: UsualThickness
): 'thin' | 'thick' | null => {
  const { size, way, length } = stroke
  const own = way && usual[way]
  if (!own || !usual.isEven) return null
  if (size < own * THIN) {
    if (length < own * MIN_THIN_LENGTH) return null
    const [narrower, wider] = measureRoom(ink, stroke)
    const hasRoom =
      narrower >= own * MIN_ROOM.narrower && wider >= own * MIN_ROOM.wider
    return hasRoom ? 'thin' : null
  }
  const other = usual[way === 'level' ? 'upright' : 'level'] ?? 0
  const most = Math.max(own * THICK, other * AS_THE_OTHER_WAY)
  return size > most && !isSwelling(ink, stroke, most) ? 'thick' : null
}

export const findUsualThickness = (
  sample: SampledCharacter[]
): UsualThickness => {
  const read = (wanted: StrokeWay) => {
    const sizes = sample
      .flatMap(
        ({ sides }) =>
          findCommonSize(sides.filter(({ way }) => way === wanted)) ?? []
      )
      .sort((a, b) => a - b)
    const at = (share: number) => sizes[Math.floor(sizes.length * share)]!
    const isEnough =
      sizes.length >= Math.max(MIN_CHARACTERS, sample.length * MIN_SHARE)
    return isEnough && at(SPREAD.to) <= at(SPREAD.from) * SPREAD.most
      ? at(0.5)
      : null
  }
  const [level, upright] = [read('level'), read('upright')]
  const usual = { level, upright, isEven: level !== null && upright !== null }
  const marked = sample.filter(({ ink, sides }) =>
    sides.some(({ stroke }) => judgeThickness(ink, stroke, usual))
  )
  return { ...usual, isEven: usual.isEven && marked.length <= MAX_MARKED }
}
