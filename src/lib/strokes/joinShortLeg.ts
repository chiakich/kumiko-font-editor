// A leg so short that the corner has no room on its inner side, as the hook of
// a bold 豎鉤. The inner side of the long leg then ends where it meets the end
// of the short one.

import { directionOf, distance, type Point } from '@/lib/curves/bezier'
import {
  along,
  ARC_STEPS,
  findCrossing,
  listArc,
  reverse,
  type Section,
  type Side,
  type SidePoint,
} from '@/lib/strokes/sides'

const turnAround = (sides: Side[]): Side[] =>
  sides.toReversed().map((side) => ({
    ...side,
    points: side.points.toReversed().map((point) => ({
      ...point,
      direction: reverse(point.direction),
      heading: reverse(point.heading),
    })),
  }))

const placeAt = (point: SidePoint, { x, y }: Point): SidePoint => ({
  ...point,
  x,
  y,
  knot: undefined,
})

interface ShortLeg {
  // Along the long leg to the corner.
  long: Side[]
  // Away from the corner, as the outer side of the short leg.
  short: Side[]
  outer: Side[]
  tip: SidePoint
  half: number
}

const joinLeg = (
  { long, short, outer, tip, half }: ShortLeg,
  isRound: boolean
) => {
  const last = long.at(-1)!
  const corner = last.points.at(-1)!
  const outerPoints = outer.flatMap(({ points }) => points)
  const innerEnd = short.at(-1)!.points.at(-1)!
  const outerEnd = outerPoints.at(-1)!
  const isArc = isRound && half >= 1
  const end = isArc
    ? [
        ...listArc(innerEnd, tip, tip.direction),
        ...listArc(outerEnd, tip, tip.direction).toReversed().slice(1),
      ]
    : [innerEnd, outerEnd]
  const reach = 3 * distance(innerEnd, outerEnd)
  if (distance(outerPoints[0]!, outerEnd) > reach) return null
  const line = [...last.points, along(corner, corner.direction, reach)]
  const back = outerPoints.toReversed()
  const chains = [
    [...end, ...back.slice(1)],
    // The end can lie within the long leg as well.
    [along(outerEnd, outerEnd.direction, reach), ...back],
  ]
  const isLonger = !findCrossing(line, chains[0]!)
  const chain = chains[isLonger ? 1 : 0]!
  const place = findCrossing(line, chain)
  if (!place) return null
  const kept = last.points.slice(0, place.index + 1)
  const start = short[0]!.points[0]!
  const isOnCut = !isLonger && place.at < (isArc ? ARC_STEPS - 1 : 1)
  last.points = [...kept, placeAt(corner, place)]
  short.splice(0, short.length, {
    isStraight: true,
    points: [placeAt(start, place), placeAt(innerEnd, place)],
  })
  if (isOnCut) return { hasEnd: true }
  // Nothing of the short leg sticks out of the long one but its outer corner.
  const rest = [...chain.slice(place.at + 1).toReversed(), place]
  const known = new Set<Point>(outerPoints)
  outer.splice(0, outer.length, {
    isStraight: outer[0]!.isStraight && rest.length === 2,
    points: rest.map((point, at) =>
      known.has(point)
        ? (point as SidePoint)
        : {
            ...placeAt(outerEnd, point),
            direction:
              directionOf(rest[at - 1]!, rest[at + 1] ?? point) ??
              outerEnd.direction,
          }
    ),
  })
  return { hasEnd: false }
}

export const joinShortLeg = (
  sections: Section[],
  index: number,
  inside: 'left' | 'right',
  isRound: boolean
): boolean => {
  const outside = inside === 'left' ? 'right' : 'left'
  const before = sections[index]!
  const after = sections[index + 1]!
  const joinLast = () => {
    if (index + 2 !== sections.length) return false
    const joined = joinLeg(
      {
        long: before[inside],
        short: after[inside],
        outer: after[outside],
        tip: after.end,
        half: after.endHalf,
      },
      isRound
    )
    if (joined && !joined.hasEnd) after.endHalf = 0
    return Boolean(joined)
  }
  const joinFirst = () => {
    if (index !== 0) return false
    const long = turnAround(after[inside])
    const short = turnAround(before[inside])
    const outer = turnAround(before[outside])
    const tip = {
      ...before.start,
      direction: reverse(before.start.direction),
    }
    const joined = joinLeg(
      { long, short, outer, tip, half: before.startHalf },
      isRound
    )
    if (!joined) return false
    after[inside] = turnAround(long)
    before[inside] = turnAround(short)
    before[outside] = turnAround(outer)
    if (!joined.hasEnd) before.startHalf = 0
    return true
  }
  const lengthOf = ({ start, end }: Section) => distance(start, end)
  return lengthOf(after) <= lengthOf(before) ? joinLast() : joinFirst()
}
