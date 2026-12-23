import type { Arguments } from '@/features/common/assistant/assistantProject'
import type { Rect } from '@/lib/components/componentAssembly'
import type { LayoutPart } from '@/lib/components/glyphAssembly'

const MAX_WIDTH = 4
const MAX_BOX_DISTANCE = 2
const MIN_BOX_SIZE = 1 / 200
const MIN_WEIGHT = 0.8
const MAX_WEIGHT = 1.25

export const readWidth = (value: unknown, unitsPerEm: number) => {
  if (value === undefined) {
    return undefined
  }
  const width = typeof value === 'number' ? Math.round(value) : Number.NaN
  if (!(width >= 1 && width <= unitsPerEm * MAX_WIDTH)) {
    throw new Error(
      `"width" must be a number from 1 to ${unitsPerEm * MAX_WIDTH} font units.`
    )
  }
  return width
}

export const isRect = (value: unknown): value is Rect =>
  typeof value === 'object' &&
  value !== null &&
  (['xMin', 'yMin', 'xMax', 'yMax'] as const).every((side) =>
    Number.isFinite((value as Rect)[side])
  ) &&
  (value as Rect).xMin < (value as Rect).xMax &&
  (value as Rect).yMin < (value as Rect).yMax

const checkBox = (
  part: string,
  box: Rect,
  glyphBox: Rect,
  unitsPerEm: number
) => {
  const minSize = unitsPerEm * MIN_BOX_SIZE
  if (box.xMax - box.xMin < minSize || box.yMax - box.yMin < minSize) {
    throw new Error(
      `The box of ${part} is too small. It needs at least ${minSize} font units on each side.`
    )
  }
  checkReach(`The box of ${part}`, box, glyphBox, unitsPerEm)
}

export const checkReach = (
  name: string,
  box: Rect,
  glyphBox: Rect,
  unitsPerEm: number
) => {
  const reach = unitsPerEm * MAX_BOX_DISTANCE
  const [left, right, bottom, top] = [
    glyphBox.xMin - reach,
    glyphBox.xMax + reach,
    glyphBox.yMin - reach,
    glyphBox.yMax + reach,
  ]
  if (
    box.xMin < left ||
    box.xMax > right ||
    box.yMin < bottom ||
    box.yMax > top
  ) {
    throw new Error(
      `${name} is too far from the glyph. Keep x from ${left} to ${right} and y from ${bottom} to ${top}.`
    )
  }
}

export const readBox = (
  value: unknown,
  name: string,
  glyphBox: Rect,
  unitsPerEm: number
) => {
  if (value === undefined) {
    return undefined
  }
  if (!isRect(value)) {
    throw new Error(
      `The box of ${name} needs xMin < xMax and yMin < yMax in font units.`
    )
  }
  checkBox(name, value, glyphBox, unitsPerEm)
  return value
}

// Shown from 1, kept from 0.
export const readPieces = (value: unknown, from: string) => {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every((piece) => Number.isInteger(piece) && piece >= 1)
  ) {
    throw new Error(
      `"pieces" must list numbers that view_glyphs shows for ${from}.`
    )
  }
  return [...new Set(value.map((piece) => piece - 1))]
}

const readWeight = (value: unknown, part: string) => {
  if (value === undefined) {
    return undefined
  }
  if (
    !(typeof value === 'number' && value >= MIN_WEIGHT && value <= MAX_WEIGHT)
  ) {
    throw new Error(
      `The weight of ${part} must be a number from ${MIN_WEIGHT} to ${MAX_WEIGHT}.`
    )
  }
  return value
}

type PartRequest = Omit<LayoutPart, 'slot'>

export const readPartRequests = (
  value: unknown,
  glyphBox: Rect,
  unitsPerEm: number
): PartRequest[] | null => {
  if (value === undefined) {
    return null
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('"parts" must be a list of parts.')
  }
  return value.map(({ part, from, ...rest }: Arguments) => {
    if (typeof part !== 'string' || [...part].length !== 1) {
      throw new Error('Each part needs "part", one character.')
    }
    const box = readBox(rest.box, part, glyphBox, unitsPerEm)
    const weight = readWeight(rest.weight, part)
    if (rest.pieces !== undefined && typeof from !== 'string') {
      throw new Error(`"pieces" of ${part} needs "from" as well.`)
    }
    return {
      part,
      // Pieces are counted in one character, so another one drops them.
      ...(typeof from === 'string'
        ? {
            from,
            pieces:
              rest.pieces === undefined
                ? undefined
                : readPieces(rest.pieces, from),
          }
        : {}),
      ...(box === undefined ? {} : { box }),
      ...(weight === undefined ? {} : { weight }),
    }
  })
}

// Changes the known parts if all requested ones are among them; otherwise the
// request describes the whole character.
export const planLayout = (
  known: LayoutPart[],
  requests: PartRequest[] | null,
  toForm: (part: string) => string,
  toSlot: (box: Rect) => LayoutPart['slot']
): LayoutPart[] => {
  if (!requests) {
    return known
  }
  const free = [...known]
  const matches = requests.map(({ part }) => {
    const index = free.findIndex(
      (other) => other.part === part || toForm(other.part) === toForm(part)
    )
    return index < 0 ? undefined : free.splice(index, 1)[0]
  })
  const planned = requests.map((request, index): LayoutPart => {
    const match = matches[index]
    if (match) {
      return { ...match, ...request }
    }
    if (!request.box) {
      throw new Error(
        `Kumiko does not know where ${request.part} goes in this character. Give its box.`
      )
    }
    return { ...request, slot: toSlot(request.box) }
  })
  return matches.every(Boolean)
    ? known.map((part) => {
        const index = matches.indexOf(part)
        return index < 0 ? part : planned[index]!
      })
    : planned
}
