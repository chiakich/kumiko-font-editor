import { PIN_SIZE, type Point } from '@/features/editor/comments/commentPlaces'

export const TAG_SIZE = 18
const REACH = 22
const TOUCH_MARGIN = 11
const POINT_ROOM = 18

const DIAGONAL = REACH * Math.SQRT1_2
// Pins of comments go up to the right, so that side comes late.
const SIDES: Point[] = [
  { x: DIAGONAL, y: DIAGONAL },
  { x: -DIAGONAL, y: DIAGONAL },
  { x: -DIAGONAL, y: -DIAGONAL },
  { x: 0, y: REACH },
  { x: -REACH, y: 0 },
  { x: REACH, y: 0 },
  { x: 0, y: -REACH },
  { x: DIAGONAL, y: -DIAGONAL },
]

const isUnderPin = ({ x, y }: Point, pin: Point) => {
  const room = TAG_SIZE / 2
  return (
    x > pin.x - room &&
    x < pin.x + PIN_SIZE + room &&
    y > pin.y - PIN_SIZE - room &&
    y < pin.y + room
  )
}

// Where the tag of each mark goes, seen from its place and in pixels: beside
// the points and pins, never on them if there is any room.
export const placeTags = (
  places: Point[],
  pins: Point[],
  points: Point[],
  zoom: number
): Point[] => {
  const toPixels = ({ x, y }: Point) => ({ x: x * zoom, y: -y * zoom })
  const shownPins = pins.map(toPixels)
  const tags: Point[] = []
  return places.map((place) => {
    const at = toPixels(place)
    const near = points
      .map(toPixels)
      .filter(
        ({ x, y }) =>
          Math.abs(x - at.x) < REACH + POINT_ROOM &&
          Math.abs(y - at.y) < REACH + POINT_ROOM
      )
    const costOf = (side: Point) => {
      const tag = { x: at.x + side.x, y: at.y + side.y }
      const isWithin = (room: number) => (other: Point) =>
        Math.hypot(other.x - tag.x, other.y - tag.y) < room
      return (
        tags.filter(isWithin(TAG_SIZE + 2)).length * 100 +
        shownPins.filter((pin) => isUnderPin(tag, pin)).length * 100 +
        near.filter(isWithin(POINT_ROOM)).length
      )
    }
    const best = SIDES.reduce((one, other) =>
      costOf(other) < costOf(one) ? other : one
    )
    tags.push({ x: at.x + best.x, y: at.y + best.y })
    return best
  })
}

export const isInTag = (point: Point, tag: Point, isTouch: boolean) =>
  Math.hypot(point.x - tag.x, point.y - tag.y) <=
  TAG_SIZE / 2 + (isTouch ? TOUCH_MARGIN : 2)
