import {
  type Point,
  type Anchor,
  type Segment,
  type Span,
  type Outline,
  placeAnchor,
} from '@/lib/components/partScaling/outline'

const MAX_DETAIL_RUN = 4

const MAX_DETAIL_EDGE = 2

// Terminals and corners: short runs of outline that no stroke edge faces.
export const markDetails = (
  { segments }: Outline,
  stemSpans: Span[],
  stemSize: number
) => {
  const paired = new Float64Array(segments.length)
  for (const { edge } of stemSpans) {
    paired[edge.segment]! += edge.length
  }
  const isLoose = segments.map(
    (segment, index) =>
      segment.length <= stemSize * MAX_DETAIL_EDGE &&
      paired[index]! < segment.length / 2
  )
  let first = 0
  while (first < segments.length) {
    let end = first
    while (
      end < segments.length &&
      segments[end]!.path === segments[first]!.path
    ) {
      end += 1
    }
    const count = end - first
    const loose = (index: number) => isLoose[first + ((index + count) % count)]
    for (let index = 0; index < count; index += 1) {
      if (!loose(index) || (loose(index - 1) && index > 0)) {
        continue
      }
      let runStart = index
      while (loose(runStart - 1) && index - runStart < count) {
        runStart -= 1
      }
      let runEnd = index
      let length = 0
      while (loose(runEnd) && runEnd - runStart < count) {
        length += segments[first + ((runEnd + count) % count)]!.length
        runEnd += 1
      }
      if (length <= stemSize * MAX_DETAIL_RUN) {
        for (let at = runStart; at < runEnd; at += 1) {
          segments[first + ((at + count) % count)]!.isDetail = true
        }
      }
    }
    first = end
  }
}

const angleOf = (from: Point, to: Point) =>
  Math.atan2(to.y - from.y, to.x - from.x)

// How far the end of a stroke turns when its box changes proportion.
const turnBetween = (from: Anchor, to: Anchor, base: Point[]) => {
  const turn =
    angleOf(placeAnchor(from, base), placeAnchor(to, base)) - angleOf(from, to)
  return Math.atan2(Math.sin(turn), Math.cos(turn))
}

export interface DetailShape {
  cos: number
  sin: number
}

// Terminals and corners follow the strokes they end, scaled as a whole.
export const shapeDetails = (
  segments: Segment[],
  base: Point[],
  factor: number
): DetailShape[] => {
  const byPath = new Map<number, Segment[]>()
  for (const segment of segments) {
    const list = byPath.get(segment.path)
    if (list) {
      list.push(segment)
    } else {
      byPath.set(segment.path, [segment])
    }
  }
  const nearestTurn = (list: Segment[], index: number, step: 1 | -1) => {
    for (let offset = 1; offset < list.length; offset += 1) {
      const at = (index + step * offset + list.length * offset) % list.length
      const { isDetail, controls } = list[at]!
      if (!isDetail) {
        return step > 0
          ? turnBetween(controls[0]!, controls[1]!, base)
          : turnBetween(controls.at(-2)!, controls.at(-1)!, base)
      }
    }
    return 0
  }
  return [...byPath.values()].flatMap((list) =>
    list.map((segment, index) => {
      const turn = segment.isDetail
        ? (nearestTurn(list, index, -1) + nearestTurn(list, index, 1)) / 2
        : 0
      return { cos: Math.cos(turn) * factor, sin: Math.sin(turn) * factor }
    })
  )
}

export const shapeDelta = (
  from: Point,
  to: Point,
  { cos, sin }: DetailShape
) => {
  const x = to.x - from.x
  const y = to.y - from.y
  return { x: x * cos - y * sin, y: x * sin + y * cos }
}

const DETAIL_TOLERANCE = 0.5

// Share of the terminals and corners that did not keep their shape.
export const measureDetails = (
  segments: Segment[],
  positions: Point[],
  detailShapes: DetailShape[]
) => {
  let total = 0
  let distorted = 0
  segments.forEach(({ controls, isDetail }, index) => {
    if (!isDetail) {
      return
    }
    const [first, last] = [controls[0]!, controls.at(-1)!]
    const from = placeAnchor(first, positions)
    const to = placeAnchor(last, positions)
    const shape = shapeDelta(first, last, detailShapes[index]!)
    const wanted = Math.hypot(shape.x, shape.y)
    const error = Math.hypot(to.x - from.x - shape.x, to.y - from.y - shape.y)
    total += wanted
    if (error > Math.max(3, wanted * DETAIL_TOLERANCE)) {
      distorted += wanted
    }
  })
  return total > 0 ? distorted / total : 0
}
