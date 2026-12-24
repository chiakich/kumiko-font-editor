// Gives a part another stroke weight. Strokes stay where they are, the part
// keeps its outer size and every node stays.

import type { PathData } from '@/domain'
import type { Outline, Point, Span } from '@/lib/components/partScaling/outline'
import {
  type StemWidths,
  blendByDirection,
  medianSize,
} from '@/lib/components/partScaling/stems'
import { readContacts } from '@/lib/components/partWeight/contacts'
import {
  type Room,
  type WeightIssue,
  explainMiss,
  findRoom,
  inspectWeight,
  isRefused,
  openingOf,
  placeEdges,
  rangeOf,
} from '@/lib/components/partWeight/inspectWeight'
import {
  type EndShares,
  moveSides,
} from '@/lib/components/partWeight/moveSides'
import {
  type PartWeight,
  type Reading,
  alignedWith,
  isTooLarge,
  readWeight,
} from '@/lib/components/partWeight/readWeight'

const SHARE_RANGE = { min: 0.1, max: 1.25 }

// Thin tails and hairlines change by less than the body of a stroke.
const listShares = ({ outline, stemSpans, weight }: Reading): EndShares[] => {
  const spansOf = new Map<number, Span[]>()
  for (const span of stemSpans) {
    const { segment } = span.edge
    spansOf.set(segment, [...(spansOf.get(segment) ?? []), span])
  }
  const shareOf = ({ size, edge }: Span) =>
    Math.min(
      SHARE_RANGE.max,
      Math.max(
        SHARE_RANGE.min,
        size / blendByDirection(edge.normal, weight.x, weight.y)
      )
    )
  return outline.segments.map((_, index) => {
    const spans = spansOf.get(index)
    return spans ? [shareOf(spans[0]!), shareOf(spans.at(-1)!)] : null
  })
}

const planAxis = (
  low: number,
  high: number,
  weight: number,
  factor: number,
  hasRoom: boolean
) => {
  const size = high - low
  const middle = (low + high) / 2
  const growth = weight * (factor - 1)
  if (!hasRoom) return { growth, endGrowth: 0, scale: 1, middle }
  // Pressing the part into its box again takes some of the weight away.
  const needed = growth / (1 - weight / size)
  return {
    growth: needed,
    endGrowth: needed,
    scale: (size - needed) / size,
    middle,
  }
}

const place = (
  { outline, weight }: Reading,
  shares: EndShares[],
  factor: Point,
  room: Room,
  detailWeight: number,
  isAlike: boolean
): Point[] => {
  const { xMin, xMax, yMin, yMax } = outline.bounds
  const x = planAxis(xMin, xMax, weight.x, factor.x, room.x)
  const y = planAxis(yMin, yMax, weight.y, factor.y, room.y)
  const press = (point: Point): Point => ({
    x: x.middle + (point.x - x.middle) * x.scale,
    y: y.middle + (point.y - y.middle) * y.scale,
  })
  const pressed: Outline = {
    ...outline,
    points: outline.points.map(press),
    segments: outline.segments.map((segment) => ({
      ...segment,
      controls: segment.controls.map((control) => ({
        ...control,
        ...press(control),
      })),
    })),
  }
  return moveSides(pressed, {
    shares,
    growth: { x: x.growth, y: y.growth },
    endGrowth: { x: x.endGrowth, y: y.endGrowth },
    factor,
    pressed: { x: x.scale, y: y.scale },
    isAlike,
    detailWeight,
    stemSize: Math.max(weight.x, weight.y),
  })
}

// A short stroke may get this much shorter to grow less out of its box.
const MAX_FIT = 0.08

// Curves and sharp corners end up a bit off the box.
const fitBox = ({ outline }: Reading, points: Point[], room: Room): Point[] => {
  const placed = placeEdges(outline.edges, points)
  const { bounds } = outline
  const fitAxis = (axis: 'x' | 'y', low: number, high: number) => {
    const now = rangeOf(placed, axis)
    const exact = (high - low) / Math.max(1, now.high - now.low)
    const scale = room[axis]
      ? exact
      : Math.min(1 + MAX_FIT, Math.max(1 - MAX_FIT, exact))
    const middle = (low + high) / 2
    const middleNow = (now.low + now.high) / 2
    return (value: number) => middle + (value - middleNow) * scale
  }
  const toX = fitAxis('x', bounds.xMin, bounds.xMax)
  const toY = fitAxis('y', bounds.yMin, bounds.yMax)
  return points.map(({ x, y }) => ({ x: toX(x), y: toY(y) }))
}

const CORRECTIONS = 2
// Past this it would not be the weight that was asked for.
const MAX_MISS = { units: 1.5, share: 0.03 }

// How far the strokes are from the weight they should get, for their own.
const findMiss = (
  { stemSpans, weight }: Reading,
  positions: Point[],
  factor: Point
) => {
  const missOf = (axis: 'x' | 'y') => {
    const aligned = weight.has[axis] ? alignedWith(stemSpans, axis) : stemSpans
    const now = medianSize(
      aligned.map((span) => ({ ...span, size: -openingOf(span, positions) }))
    )
    return now === null ? 0 : factor[axis] - now / weight[axis]
  }
  const { x: hasX, y: hasY } = weight.has
  const x = hasX || !hasY ? missOf('x') : 0
  const y = hasY || !hasX ? missOf('y') : 0
  return {
    x: hasX || !hasY ? x : y,
    y: hasY || !hasX ? y : x,
    size: Math.max(Math.abs(x) * weight.x, Math.abs(y) * weight.y),
  }
}

const withPositions = (
  paths: PathData[],
  positions: Point[],
  turned: Set<number>
): PathData[] => {
  let first = 0
  return paths.map((path, index) => {
    const places = positions.slice(first, (first += path.nodes.length))
    if (turned.has(index)) places.reverse()
    return {
      ...path,
      nodes: path.nodes.map((node, at) => ({ ...node, ...places[at]! })),
    }
  })
}

// A stroke as thick as the part is wide and high.
const isTooHeavy = ({ outline, weight }: Reading, factor: Point) => {
  const { xMin, xMax, yMin, yMax } = outline.bounds
  return (
    Math.max(weight.x * factor.x, weight.y * factor.y) >=
    Math.max(xMax - xMin, yMax - yMin)
  )
}

// Corners keep their shape best with the first, and strokes with the last.
const DETAIL_WEIGHTS = [1, 4, 0.25]

const rankOf = ({ issue, isSharper }: ReturnType<typeof inspectWeight>) =>
  isRefused(issue) ? 2 : isSharper ? 1 : 0

// All paths have to be closed.
export const changePartWeight = (
  paths: PathData[],
  factor: Point
): { paths: PathData[]; issue: WeightIssue | null } => {
  if (isTooLarge(paths)) return { paths, issue: 'tooLarge' }
  const reading = readWeight(paths)
  if (!reading) return { paths, issue: 'uneven' }
  if (factor.x === 1 && factor.y === 1) return { paths, issue: null }
  if (isTooHeavy(reading, factor)) return { paths, issue: 'noRoom' }
  const { weight } = reading
  const shares = listShares(reading)
  const room = findRoom(reading)
  const contacts = readContacts(
    reading.outline.edges,
    Math.max(weight.x, weight.y)
  )
  const isAlike = factor.x === factor.y
  const placeBy = (by: Point, detailWeight: number) =>
    fitBox(
      reading,
      place(reading, shares, by, room, detailWeight, isAlike),
      room
    ).map(
      // Adding zero turns -0 into 0.
      ({ x, y }) => ({ x: Math.round(x) + 0, y: Math.round(y) + 0 })
    )
  const heaviest = Math.max(weight.x * factor.x, weight.y * factor.y)
  const missed = (size: number): WeightIssue | null =>
    size <= Math.max(MAX_MISS.units, heaviest * MAX_MISS.share)
      ? null
      : explainMiss(reading, factor)
  let by = factor
  const attempt = (detailWeight: number) => {
    let positions = placeBy(by, detailWeight)
    let miss = findMiss(reading, positions, factor)
    for (let round = 0; round < CORRECTIONS && miss.size > 0; round += 1) {
      const next = { x: by.x + miss.x, y: by.y + miss.y }
      const corrected = placeBy(next, detailWeight)
      const missLeft = findMiss(reading, corrected, factor)
      // Also where it went too far to give a number.
      if (!(missLeft.size < miss.size)) break
      by = next
      positions = corrected
      miss = missLeft
    }
    const found = inspectWeight(reading, positions, factor, contacts)
    return {
      positions,
      ...found,
      issue: isRefused(found.issue)
        ? found.issue
        : (missed(miss.size) ?? found.issue),
    }
  }
  let best: ReturnType<typeof attempt> | null = null
  for (const detailWeight of DETAIL_WEIGHTS) {
    const next = attempt(detailWeight)
    if (!best || rankOf(next) < rankOf(best)) best = next
    if (rankOf(best) === 0) break
  }
  const { positions, issue } = best!
  return {
    paths: withPositions(paths, positions, reading.turned),
    issue,
  }
}

export type WeightTarget = Partial<StemWidths>

// A direction without strokes to measure changes along with the other one.
export const factorOf = (
  weight: PartWeight,
  target: WeightTarget
): Point | null => {
  const ratioOf = (axis: 'x' | 'y') =>
    target[axis] === undefined ? undefined : target[axis] / weight[axis]
  const [x, y] = [ratioOf('x'), ratioOf('y')]
  if (x === undefined && y === undefined) return null
  return {
    x: x ?? (weight.has.x ? 1 : y!),
    y: y ?? (weight.has.y ? 1 : x!),
  }
}
