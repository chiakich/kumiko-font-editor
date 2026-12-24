import type { Axis } from '@/lib/curves/bezier'
import {
  acrossOf,
  highOf,
  lowOf,
  sliceLines,
  sliceShape,
  type InkLine,
  type Shape,
  type Slice,
} from '@/lib/spacing/inkSlices'

// Two shapes that touch and only fit together where they are now, unless the
// post is one that the other can slide along.
export interface Contact {
  shapes: [number, number]
  post: number | null
  // Whether the post passes through the other one from side to side.
  crosses: boolean
}

interface Meeting {
  joined: number
  // By length of contact, where one reaches past both ends of the other.
  posts: [number, number]
  // The same, where one passes through the other from side to side.
  crossings: [number, number]
  crossed: number
  low: number
  high: number
}

const TOUCH = 0.5
const PAST = 1
// A slanted post is as long as that only in the middle of a contact.
const SOME = 0.3
const MOST = 0.8
// A post that ends sooner past a stroke is its foot, like those of 日.
const FOOT_SHARE = 0.1

const isInside = (inner: Slice, outer: Slice) =>
  outer.from < inner.from - PAST && outer.to > inner.to + PAST

const isTouching = (one: Slice, other: Slice) =>
  one.from <= other.to + TOUCH && other.from <= one.to + TOUCH

const clamp = (value: number, { from, to }: Slice) =>
  to - from <= 2 * PAST
    ? (from + to) / 2
    : Math.min(Math.max(value, from + PAST), to - PAST)

const eachPair = (
  slices: InkLine['slices'],
  visit: (
    one: InkLine['slices'][number],
    other: InkLine['slices'][number]
  ) => void
) =>
  slices.forEach((one, index) => {
    for (const other of slices.slice(index + 1)) {
      if (one.shape < other.shape) visit(one, other)
      else if (one.shape > other.shape) visit(other, one)
    }
  })

// How shapes touch, for strokes that are to move along the axis.
export const findContacts = (
  shapes: Shape[],
  axis: Axis,
  lines: InkLine[] = sliceLines(shapes, axis)
): Map<string, Contact> => {
  const meetings = new Map<string, Meeting>()
  const above = new Set<string>()
  const meetingOf = (one: { shape: number }, other: { shape: number }) => {
    const key = `${one.shape}:${other.shape}`
    const meeting: Meeting = meetings.get(key) ?? {
      joined: 0,
      posts: [0, 0],
      crossings: [0, 0],
      crossed: 0,
      low: Infinity,
      high: -Infinity,
    }
    meetings.set(key, meeting)
    return meeting
  }
  const addEnds = (
    meeting: Meeting,
    one: Slice | undefined,
    other: Slice | undefined,
    weight: number
  ) => {
    if (one && other && isInside(other, one)) meeting.posts[0] += weight
    else if (one && other && isInside(one, other)) meeting.posts[1] += weight
    else meeting.joined += weight
  }
  const addPlace = (meeting: Meeting, from: number, to: number) => {
    meeting.low = Math.min(meeting.low, from)
    meeting.high = Math.max(meeting.high, to)
  }

  for (const { slices, weight } of lines) {
    eachPair(slices, (one, other) => {
      if (isTouching(one, other)) {
        const meeting = meetingOf(one, other)
        addEnds(meeting, one, other, weight)
        addPlace(
          meeting,
          Math.max(one.from, other.from),
          Math.min(one.to, other.to)
        )
      } else if (one.from < other.from) {
        above.add(`${other.shape}>${one.shape}`)
      } else {
        above.add(`${one.shape}>${other.shape}`)
      }
    })
  }
  const overlapping = new Set(meetings.keys())
  for (const { at, slices, weight } of sliceLines(shapes, acrossOf(axis))) {
    eachPair(slices, (one, other) => {
      if (!isTouching(one, other)) return
      const isResting = !overlapping.has(`${one.shape}:${other.shape}`)
      const meeting = meetingOf(one, other)
      meeting.crossed += weight
      if (isInside(one, other)) meeting.crossings[0] += weight
      if (isInside(other, one)) meeting.crossings[1] += weight
      if (!isResting) return
      // An end that rests on a side shares no line along the axis with it.
      const place =
        (Math.max(one.from, other.from) + Math.min(one.to, other.to)) / 2
      const [first, second] = [one, other].map((slice) =>
        sliceShape(shapes[slice.shape]!, axis, clamp(place, slice)).find(
          ({ from, to }) => from <= at && to >= at
        )
      )
      addEnds(meeting, first, second, weight)
      addPlace(meeting, at - weight / 2, at + weight / 2)
    })
  }

  const size =
    Math.max(...shapes.map(({ box }) => highOf(box, axis))) -
    Math.min(...shapes.map(({ box }) => lowOf(box, axis)))
  const touched = shapes.map((_, index) => [index])
  for (const key of meetings.keys()) {
    const [first, second] = key.split(':').map(Number) as [number, number]
    touched[first]!.push(second)
    touched[second]!.push(first)
  }
  const findPost = (meeting: Meeting, pair: [number, number]) => {
    const { joined, posts, crossings, crossed, low, high } = meeting
    const isPost = (side: 0 | 1) => {
      const other = side === 0 ? 1 : 0
      const { box } = shapes[pair[side]]!
      const feet = [low - lowOf(box, axis), highOf(box, axis) - high]
      // A post that ends on something further on has no foot there.
      const isHeld = [
        (next: number) => above.has(`${pair[other]}>${next}`),
        (next: number) => above.has(`${next}>${pair[other]}`),
      ].map((isFurther) =>
        touched[pair[side]]!.some(
          (next) => next !== pair[other] && isFurther(next)
        )
      )
      return (
        ((posts[side] > posts[other] &&
          posts[side] > SOME * (joined + posts[side])) ||
          (crossed > 0 && crossings[side] >= MOST * crossed)) &&
        feet.every(
          (foot, end) =>
            foot > PAST && (foot >= FOOT_SHARE * size || isHeld[end])
        )
      )
    }
    return isPost(0) ? 0 : isPost(1) ? 1 : null
  }
  return new Map(
    [...meetings].map(([key, meeting]) => {
      const shapes = key.split(':').map(Number) as [number, number]
      const post = findPost(meeting, shapes)
      return [
        key,
        {
          shapes,
          post: post === null ? null : shapes[post],
          crosses:
            post !== null &&
            meeting.crossed > 0 &&
            meeting.crossings[post] >= MOST * meeting.crossed,
        },
      ]
    })
  )
}

// The number of the piece that each shape belongs to.
export const joinShapes = (count: number, contacts: Map<string, Contact>) => {
  const pieces = Array.from({ length: count }, (_, index) => index)
  for (const { shapes, post } of contacts.values()) {
    if (post !== null) continue
    const [first, second] = shapes.map((index) => pieces[index])
    pieces.forEach((piece, index) => {
      if (piece === second) pieces[index] = first!
    })
  }
  const numbers = [...new Set(pieces)]
  return pieces.map((piece) => numbers.indexOf(piece))
}
