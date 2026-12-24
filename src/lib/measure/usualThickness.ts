import type { Ink } from '@/lib/measure/ink'
import {
  listSides,
  measureRoom,
  runsOn,
  type Side,
  type StrokeThickness,
  type StrokeWay,
} from '@/lib/measure/measureInk'

// Null where there is too little to tell.
export interface UsualThickness extends Record<StrokeWay, number | null> {
  // Whether the strokes are alike enough to say that one is not as usual.
  isEven: boolean
}

// Shorter pieces of outline are mostly serifs and joins.
const MIN_SIDE = 0.03
const MIN_CHARACTERS = 5
const MIN_SHARE = 0.4
// Brush faces hardly have a straight level side. Per character, in ems.
const MIN_LEVEL = 0.5

// Measured with 47 installed fonts, see docs/measure-strokes.md.
const THIN = 0.55
const THICK = 1.6
// Where level strokes are thin, the thick foot of 辶 or 乚 is level as well.
const AS_THE_OTHER_WAY = 1.4
// Strokes are drawn thinner on purpose where they are close together. All in
// usual thicknesses.
const MIN_ROOM = { narrower: 0.3, wider: 0.7 }
// How long it has to stay so. Hooks and tips are thin, and strokes swell where
// they turn, but only for a short way.
const MIN_THIN_RUN = 2.5
const MIN_THICK_RUN = 1

export const sampleCharacter = (ink: Ink, unitsPerEm: number) =>
  listSides(ink, unitsPerEm * MIN_SIDE)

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
  const { size, way } = stroke
  const own = way && usual[way]
  if (!own || !usual.isEven) return null
  if (size < own * THIN) {
    const [narrower, wider] = measureRoom(ink, stroke)
    const hasRoom =
      narrower >= own * MIN_ROOM.narrower && wider >= own * MIN_ROOM.wider
    return hasRoom && runsOn(ink, stroke, own * MIN_THIN_RUN) ? 'thin' : null
  }
  const other = usual[way === 'level' ? 'upright' : 'level'] ?? 0
  const most = Math.max(own * THICK, other * AS_THE_OTHER_WAY)
  const isThick = size > most && runsOn(ink, stroke, size * MIN_THICK_RUN)
  return isThick ? 'thick' : null
}

// Of the sides of each sampled character.
export const findUsualThickness = (
  sample: Side[][],
  unitsPerEm: number
): UsualThickness => {
  const read = (wanted: StrokeWay) => {
    const sizes = sample
      .flatMap(
        (sides) =>
          findCommonSize(sides.filter(({ way }) => way === wanted)) ?? []
      )
      .sort((a, b) => a - b)
    return sizes.length >= Math.max(MIN_CHARACTERS, sample.length * MIN_SHARE)
      ? sizes[Math.floor(sizes.length / 2)]!
      : null
  }
  const [level, upright] = [read('level'), read('upright')]
  const levelLength = sample
    .flat()
    .reduce((sum, { way, length }) => sum + (way === 'level' ? length : 0), 0)
  const hasStraightSides = levelLength >= sample.length * unitsPerEm * MIN_LEVEL
  return {
    level,
    upright,
    isEven: level !== null && upright !== null && hasStraightSides,
  }
}
