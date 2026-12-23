// Predicts where a font would draw the parts of a character it does not have.

import type { Rect } from '@/lib/components/componentAssembly'

export type Side = keyof Rect

interface DrawnSlot {
  // GlyphWiki's box and the one that the font fills instead.
  slot: Rect
  bounds: Rect
}

export interface PlacementSample extends DrawnSlot {
  // What else the character holds. Null for a whole character.
  rest: DrawnSlot | null
  cost: number
}

export interface PartToPlace {
  slot: Rect
  samples: PlacementSample[]
}

interface Evidence {
  offset: number
  weight: number
}

const SIDES: Side[] = ['xMin', 'yMin', 'xMax', 'yMax']
const PART_SPREAD = 0.2
const NEIGHBOUR_SPREAD = 0.3
const DISTANT_WEIGHT = 0.03
const WHOLE_WEIGHT = 0.1
const USUAL_WEIGHT = 0.1
// Shares of the em. GlyphWiki's box of 一 has no height.
const MIN_LENGTH = 0.05
const MIN_INNER_DISTANCE = 0.1
const SAME_SIDE_TOLERANCE = 0.01

export const lengthOf = (rect: Rect, side: Side) =>
  side.startsWith('x') ? rect.xMax - rect.xMin : rect.yMax - rect.yMin

export const unionRects = (rects: Rect[]): Rect => ({
  xMin: Math.min(...rects.map(({ xMin }) => xMin)),
  yMin: Math.min(...rects.map(({ yMin }) => yMin)),
  xMax: Math.max(...rects.map(({ xMax }) => xMax)),
  yMax: Math.max(...rects.map(({ yMax }) => yMax)),
})

const stretchOf = (from: Rect, to: Rect, side: Side) =>
  Math.abs(
    Math.log(
      Math.max(1, lengthOf(from, side)) / Math.max(1, lengthOf(to, side))
    )
  )

const differenceOf = (left: Rect, right: Rect, emHeight: number) =>
  stretchOf(left, right, 'xMin') +
  stretchOf(left, right, 'yMin') +
  (Math.abs(left.xMin + left.xMax - right.xMin - right.xMax) +
    Math.abs(left.yMin + left.yMax - right.yMin - right.yMax)) /
    (4 * emHeight)

const closeness = (cost: number, spread: number) =>
  Math.exp(-((cost / spread) ** 2)) + DISTANT_WEIGHT

const combine = (evidence: Evidence[]): Evidence => {
  const weight = evidence.reduce((sum, item) => sum + item.weight, 0)
  const total = evidence.reduce(
    (sum, item) => sum + item.weight * item.offset,
    0
  )
  return { weight, offset: weight > 0 ? total / weight : 0 }
}

// How the font draws this part, and next to a neighbour also how it draws
// whatever stands beside that neighbour.
export const predictPartBoxes = (
  parts: PartToPlace[],
  emHeight: number
): Rect[] => {
  const minLength = MIN_LENGTH * emHeight
  const offsetOf = ({ slot, bounds }: DrawnSlot, target: Rect, side: Side) =>
    Math.min(
      1,
      Math.max(minLength, lengthOf(target, side)) /
        Math.max(minLength, lengthOf(slot, side))
    ) *
    (bounds[side] - slot[side])
  const isInner = (slot: Rect, whole: Rect, side: Side) =>
    Math.abs(slot[side] - whole[side]) > MIN_INNER_DISTANCE * emHeight
  const whole = unionRects(parts.map(({ slot }) => slot))
  const drawnSlots = parts.flatMap(({ samples }) =>
    samples.flatMap(({ slot, bounds, rest }) =>
      rest
        ? [{ slot, bounds }, rest].map((drawn) => ({
            drawn,
            whole: unionRects([slot, rest.slot]),
          }))
        : []
    )
  )

  const fromPart = ({ slot, samples }: PartToPlace, side: Side) =>
    samples.map((sample) => ({
      offset: offsetOf(sample, slot, side),
      // A whole character has the margins of a character, not of a part.
      weight:
        closeness(sample.cost, PART_SPREAD) * (sample.rest ? 1 : WHOLE_WEIGHT),
    }))

  const fromNeighbours = (part: PartToPlace, side: Side) =>
    parts.flatMap((neighbour) => {
      if (neighbour === part) {
        return []
      }
      const beside = unionRects(
        parts.filter((other) => other !== neighbour).map(({ slot }) => slot)
      )
      if (
        Math.abs(beside[side] - part.slot[side]) >
        SAME_SIDE_TOLERANCE * emHeight
      ) {
        return []
      }
      const { offset, weight } = combine(
        neighbour.samples.flatMap(({ rest, cost }) =>
          rest
            ? {
                offset: offsetOf(rest, part.slot, side),
                weight: closeness(
                  cost + differenceOf(rest.slot, beside, emHeight),
                  NEIGHBOUR_SPREAD
                ),
              }
            : []
        )
      )
      return { offset, weight: Math.min(1, weight) }
    })

  return parts.map((part) => {
    const box = { ...part.slot }
    for (const side of SIDES) {
      const isFacing = isInner(part.slot, whole, side)
      const usual = combine(
        drawnSlots
          .filter(
            (other) => isInner(other.drawn.slot, other.whole, side) === isFacing
          )
          .map(({ drawn }) => ({
            offset: drawn.bounds[side] - drawn.slot[side],
            weight: 1,
          }))
      )
      box[side] += combine([
        ...fromPart(part, side),
        ...(isFacing ? fromNeighbours(part, side) : []),
        { offset: usual.offset, weight: usual.weight > 0 ? USUAL_WEIGHT : 0 },
      ]).offset
    }
    return box
  })
}
