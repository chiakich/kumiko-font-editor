// Cuts closed outlines along a line. Curves stay as they are, apart from
// being split where the line crosses them.

import { getNodeSegmentType, type PathData } from '@/domain'
import { splitSegments } from '@/lib/components/partScaling/outline'

export interface CutPoint {
  x: number
  y: number
}

type Curve = NonNullable<ReturnType<typeof getNodeSegmentType>>

interface CutSegment {
  // Start, handles and end.
  controls: CutPoint[]
  curve: Curve
  isSmooth: boolean
  next: CutSegment | null
}

interface Crossing {
  segment: CutSegment
  t: number
  along: number
  isUpwards: boolean
}

const STEPS = 16
const BISECTIONS = 40
// Keeps the line off the points of the outline.
const NUDGE = 0.013
const MIN_AREA = 1

const mix = (a: CutPoint, b: CutPoint, t: number) => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
})

const splitControls = (
  controls: CutPoint[],
  t: number
): [CutPoint[], CutPoint[]] => {
  const before: CutPoint[] = []
  const after: CutPoint[] = []
  let points = controls
  while (points.length > 0) {
    before.push(points[0]!)
    after.unshift(points.at(-1)!)
    points = points
      .slice(1)
      .map((point, index) => mix(points[index]!, point, t))
  }
  return [before, after]
}

const readSegments = (path: PathData): CutSegment[] => {
  const isCubic = path.nodes.some(
    (node) => getNodeSegmentType(node) === 'cubic'
  )
  const segments = splitSegments(path, 0).map((controls): CutSegment => {
    const end = controls.at(-1)!
    const node = end.nodes.length === 1 ? path.nodes[end.nodes[0]!]! : null
    return {
      controls: controls.map(({ x, y }) => ({ x, y })),
      curve: controls.length === 2 ? 'line' : isCubic ? 'cubic' : 'quadratic',
      isSmooth: node?.kind === 'oncurve' && node.smooth === true,
      next: null,
    }
  })
  segments.forEach((segment, index) => {
    segment.next = segments[(index + 1) % segments.length]!
  })
  return segments
}

const isPointLike = ({ controls: [start, ...rest] }: CutSegment) =>
  rest.every(
    ({ x, y }) =>
      Math.round(x) === Math.round(start!.x) &&
      Math.round(y) === Math.round(start!.y)
  )

const writePath = (id: string, segments: CutSegment[]): PathData => ({
  id,
  closed: true,
  nodes: segments
    .filter((segment) => !isPointLike(segment))
    .flatMap(({ controls, curve, isSmooth }, index) =>
      controls.slice(1).map((point, at) => {
        const position = {
          id: `${id}-${index}-${at}`,
          x: Math.round(point.x),
          y: Math.round(point.y),
        }
        return at === controls.length - 2
          ? {
              ...position,
              kind: 'oncurve' as const,
              segmentType: curve,
              ...(isSmooth ? { smooth: true } : {}),
            }
          : { ...position, kind: 'offcurve' as const }
      })
    ),
})

const findCrossings = (
  segments: CutSegment[],
  from: CutPoint,
  to: CutPoint,
  nudge: number
): Crossing[] => {
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  const along = { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
  const heightOf = ({ x, y }: CutPoint) =>
    (y - from.y) * along.x - (x - from.x) * along.y - nudge
  return segments.flatMap((segment) => {
    const pointAt = (t: number) => splitControls(segment.controls, t)[1][0]!
    const found: Crossing[] = []
    const steps = segment.controls.length === 2 ? 1 : STEPS
    for (let step = 0; step < steps; step += 1) {
      let low = step / steps
      let high = (step + 1) / steps
      const isUpwards = heightOf(pointAt(low)) < 0
      if (isUpwards === heightOf(pointAt(high)) < 0) {
        continue
      }
      for (let round = 0; round < BISECTIONS; round += 1) {
        const t = (low + high) / 2
        if (heightOf(pointAt(t)) < 0 === isUpwards) {
          low = t
        } else {
          high = t
        }
      }
      const point = pointAt(high)
      const position =
        (point.x - from.x) * along.x + (point.y - from.y) * along.y
      if (position > 0 && position < length) {
        found.push({ segment, t: high, along: position, isUpwards })
      }
    }
    return found
  })
}

const areaOf = ({ nodes }: PathData) =>
  nodes.reduce((sum, { x, y }, index) => {
    const next = nodes[(index + 1) % nodes.length]!
    return sum + x * next.y - next.x * y
  }, 0) / 2

const cutBeside = (
  paths: PathData[],
  from: CutPoint,
  to: CutPoint,
  nudge: number
): PathData[] | null => {
  const contours = paths.map(readSegments)
  const crossings = contours
    .flatMap((segments) => findCrossings(segments, from, to, nudge))
    .sort((left, right) => left.along - right.along)
  // With the ink on the left of the outline, a line enters it where the
  // outline goes down.
  const entersUpwards = areaOf(paths[0]!) < 0
  if (
    crossings.length === 0 ||
    crossings.length % 2 !== 0 ||
    crossings[0]!.isUpwards !== entersUpwards ||
    crossings.some(
      ({ isUpwards }, index) =>
        index % 2 === 1 && isUpwards === crossings[index - 1]!.isUpwards
    )
  ) {
    return null
  }

  const all = new Set(contours.flat())
  const ends = new Map<Crossing, { before: CutSegment; after: CutSegment }>()
  for (const segment of new Set(crossings.map((cut) => cut.segment))) {
    const cuts = crossings.filter((cut) => cut.segment === segment)
    let rest = segment
    let start = 0
    for (const cut of cuts.sort((left, right) => left.t - right.t)) {
      const [before, after] = splitControls(
        rest.controls,
        (cut.t - start) / (1 - start)
      )
      const following: CutSegment = { ...rest, controls: after }
      // The first piece keeps its identity, as its neighbour points to it.
      Object.assign(rest, { controls: before, isSmooth: false, next: null })
      all.add(following)
      ends.set(cut, { before: rest, after: following })
      rest = following
      start = cut.t
    }
  }
  const join = (left: CutSegment, right: CutSegment) => {
    const edge: CutSegment = {
      controls: [left.controls.at(-1)!, right.controls[0]!],
      curve: 'line',
      isSmooth: false,
      next: right,
    }
    left.next = edge
    all.add(edge)
  }
  for (let index = 0; index < crossings.length; index += 2) {
    const first = ends.get(crossings[index]!)!
    const second = ends.get(crossings[index + 1]!)!
    join(first.before, second.after)
    join(second.before, first.after)
  }

  const result: PathData[] = []
  let hasSliver = false
  while (all.size > 0) {
    const [start] = all
    const segments: CutSegment[] = []
    for (
      let segment: CutSegment = start!;
      all.delete(segment);
      segment = segment.next!
    ) {
      segments.push(segment)
    }
    const path = writePath(`${paths[0]!.id}/${result.length}`, segments)
    if (Math.abs(areaOf(path)) < MIN_AREA) {
      hasSliver = true
    } else {
      result.push(path)
    }
  }
  // The line ran along an edge and cut nothing off.
  return hasSliver && result.length === paths.length ? null : result
}

// Null unless the line starts and ends outside of the ink and crosses it.
// The paths must be one outline with its holes.
export const cutOutline = (paths: PathData[], from: CutPoint, to: CutPoint) =>
  // A line from corner to corner may be inside on one side only.
  cutBeside(paths, from, to, NUDGE) ?? cutBeside(paths, from, to, -NUDGE)
