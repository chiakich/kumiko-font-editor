import type { PathData } from '@/domain'
import {
  mapGlyphwikiBoxToFontUnits,
  type Rect,
} from '@/lib/components/componentAssembly'
import { fitBox, isStroke, type PartFace } from '@/lib/components/missingParts'
import type { PartSlot } from '@/lib/components/radicalForms'
import type { PartFrame } from '@/lib/components/partReplacement'
import { readShape, sliceShape, type Slice } from '@/lib/spacing/inkSlices'

const LINES = 100
// Of the em, for what sticks out of it.
const MARGIN = 0.2

const placeOf = (
  box: PartSlot['box'],
  { advanceWidth, verticalBox }: PartFrame,
  face: PartFace
) => mapGlyphwikiBoxToFontUnits(fitBox(box, face), advanceWidth, verticalBox)

const WHOLE = { x1: 0, y1: 0, x2: 200, y2: 200 }

// The ink of a drawing, sliced once to be measured in many places.
interface InkRows {
  step: number
  rows: Array<{ y: number; slices: Slice[] }>
  em: Rect
}

const sliceInk = (
  paths: PathData[],
  frame: PartFrame,
  face: PartFace
): InkRows => {
  // The metrics of a font can lie far from what it draws.
  const em = placeOf(WHOLE, frame, face)
  const height = em.yMax - em.yMin
  const step = (height * (1 + 2 * MARGIN)) / LINES
  const shape = readShape(paths.filter(({ closed }) => closed))
  return {
    step,
    rows: Array.from({ length: LINES }, (_, index) => {
      const y = em.yMin - height * MARGIN + (index + 0.5) * step
      return { y, slices: sliceShape(shape, 'x', y) }
    }),
    em,
  }
}

const lengthIn = ({ from, to }: Slice, { xMin, xMax }: Rect) =>
  Math.max(0, Math.min(to, xMax) - Math.max(from, xMin))

// Strokes get longer with their place but hardly thicker, so this is about the
// same for a part in places of different sizes.
const perSize = (area: number, { xMin, xMax, yMin, yMax }: Rect) =>
  area / Math.sqrt(Math.max(1, xMax - xMin) * Math.max(1, yMax - yMin))

const measureInside = ({ rows, step }: InkRows, place: Rect) => {
  let length = 0
  for (const { y, slices } of rows) {
    if (y < place.yMin || y > place.yMax) continue
    for (const slice of slices) length += lengthIn(slice, place)
  }
  return length * step
}

const measureOutside = ({ rows, step }: InkRows, places: Rect[]) => {
  const inOrder = [...places].sort((left, right) => left.xMin - right.xMin)
  let length = 0
  for (const { y, slices } of rows) {
    const crossed = inOrder.filter(({ yMin, yMax }) => y >= yMin && y <= yMax)
    for (const { from, to } of slices) {
      let start = from
      for (const { xMin, xMax } of crossed) {
        length += Math.max(0, Math.min(to, xMin) - start)
        start = Math.max(start, xMax)
      }
      length += Math.max(0, to - start)
    }
  }
  return length * step
}

interface InkOf {
  name: string
  ink: number
}

// What finished characters hold, sorted by the number of strokes.
export interface InkHabits {
  characters: InkOf[]
  parts: InkOf[]
}

export interface InkSample {
  character: string
  paths: PathData[]
  slots: PartSlot[]
  frame: PartFrame
}

export const measureSampleInk = (
  { character, paths, slots, frame }: InkSample,
  face: PartFace
): InkHabits => {
  const rows = sliceInk(paths, frame, face)
  return {
    characters: [
      { name: character, ink: perSize(measureInside(rows, rows.em), rows.em) },
    ],
    parts: slots
      .filter((slot) => !isStroke(slot))
      .map(({ form, box }) => {
        const place = placeOf(box, frame, face)
        return { name: form, ink: perSize(measureInside(rows, place), place) }
      }),
  }
}

// Compared with what has about as many strokes.
const NEAR_SHARE = 1 / 12
const MIN_NEAR = 20
const MIN_SAME_PART = 3
// Parts are drawn lighter in one character than in another.
const ENOUGH_OF_PART = 0.6
const ENOUGH_OF_CHARACTER = 0.65

// The order that dictionaries use, which every browser brings along.
const strokeOrder = new Intl.Collator('zh-Hant-u-co-stroke')
const MORE_AND_MORE_STROKES = [...'乙人大心白米車門神馬魚黃龍']
const byStrokes = (left: string, right: string) =>
  strokeOrder.compare(left, right)
const canSortByStrokes = MORE_AND_MORE_STROKES.slice(1).every(
  (character, index) => byStrokes(MORE_AND_MORE_STROKES[index]!, character) < 0
)
// Rare characters have no strokes in that order and come behind all others.
const MOST_STROKES = '龘'
const hasStrokes = (name: string) => byStrokes(name, MOST_STROKES) <= 0

const sortInk = (inks: InkOf[]) =>
  inks.sort((left, right) => byStrokes(left.name, right.name))

// Null where nothing can be compared.
export const joinInkHabits = (samples: InkHabits[]): InkHabits | null =>
  canSortByStrokes && samples.length > 0
    ? {
        characters: sortInk(samples.flatMap(({ characters }) => characters)),
        parts: sortInk(samples.flatMap(({ parts }) => parts)),
      }
    : null

const listNear = (inks: InkOf[], name: string) => {
  if (!hasStrokes(name)) return []
  const known = inks.filter((ink) => hasStrokes(ink.name))
  const place = known.findIndex((ink) => byStrokes(ink.name, name) >= 0)
  const middle = place < 0 ? known.length : place
  const reach = Math.max(MIN_NEAR, known.length * NEAR_SHARE) / 2
  return known
    .slice(Math.max(0, Math.floor(middle - reach)), Math.ceil(middle + reach))
    .filter((ink) => ink.name !== name)
    .map(({ ink }) => ink)
    .sort((left, right) => left - right)
}

const leastInkOf = ({ parts }: InkHabits, form: string) => {
  const same = parts.filter(({ name }) => name === form)
  if (same.length >= MIN_SAME_PART) {
    return Math.min(...same.map(({ ink }) => ink))
  }
  const near = listNear(parts, form)
  return near[Math.floor(near.length / 10)] ?? 0
}

type LacksInk = (slot: PartSlot) => boolean

// Tells of a part whether it is still to be drawn, or at least the most of it.
export const createInkTest = (
  { character, paths, frame }: Omit<InkSample, 'slots'>,
  face: PartFace,
  habits: InkHabits
): LacksInk => {
  const rows = sliceInk(paths, frame, face)
  const near = listNear(habits.characters, character)
  const usual = near[near.length >> 1] ?? 0
  const whole = perSize(measureInside(rows, rows.em), rows.em)
  if (whole >= usual * ENOUGH_OF_CHARACTER) return () => false
  return ({ form, box, siblings }) => {
    const place = placeOf(box, frame, face)
    // GlyphWiki can have it in another place, so what no other part claims
    // counts too.
    const own = Math.max(
      measureInside(rows, place),
      measureOutside(
        rows,
        siblings.map((sibling) => placeOf(sibling, frame, face))
      )
    )
    return perSize(own, place) < leastInkOf(habits, form) * ENOUGH_OF_PART
  }
}
