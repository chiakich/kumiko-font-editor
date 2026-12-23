import type { OnCurvePathNode } from '@/domain'
import { generateId } from '@/domain/glyphGeometry'
import {
  cross,
  dot,
  roundHandle,
  roundPoint,
  subtract,
  type Point,
} from '@/lib/curves/bezier'
import { makeHandle, type Contour, type Segment } from '@/lib/curves/contour'
import { listCrossedKnots } from '@/lib/corners/crossings'
import { readCurveEnd } from '@/lib/corners/curveMeet'
import {
  curveOf,
  lengthOf,
  meetLines,
  move,
  normalOf,
  previousSegment,
  RADIANS,
  readTangents,
  rotate,
  signedTurn,
} from '@/lib/corners/outline'
import { dropDoubledPoints } from '@/lib/corners/doubledPoints'
import { mergeNearPoints } from '@/lib/corners/nearPoints'
import { takeRange } from '@/lib/corners/restoreCorners'
import {
  solveRadii,
  type Fillet,
  type Solution,
} from '@/lib/corners/solveRadii'

export interface CornerTarget {
  // A point of the first contour; the others have it at the same place.
  knotId: string
  // By master.
  radii: number[]
}

export interface RoundedContours {
  contours: Contour[]
  // The points of each new arc in the first contour.
  arcs: string[][]
  // Corners cut down so that two of them meet, as at the end of a stroke.
  joined: number
  // Other corners that had no room for the whole radius.
  tight: number
  // Corners without room for any arc.
  dropped: string[]
}

type CurveKind = 'cubic' | 'quadratic'

const LEAST_REACH = 2
const NEARLY_MET = 4
const LEAST_RADIUS = 1.5
// Smaller than wanted and smaller than this, it is only a dent.
const LEAST_CUT_RADIUS = 3
const LEAST_TURN = 5 * RADIANS
const MOST_TURN = 175 * RADIANS
const ATTEMPTS = 6
const SMALLER = 0.7
const QUADRATIC_TURN = 46 * RADIANS
const NEARBY = [-1, 0, 1]

// Staying on the line matters more than how far along it.
const roundOnLine = (point: Point, direction: Point): Point => {
  const middle = roundPoint(point)
  let best = middle
  let lowest = Infinity
  for (const x of NEARBY) {
    for (const y of NEARBY) {
      const place = { x: middle.x + x, y: middle.y + y }
      const off = subtract(place, point)
      const cost =
        Math.abs(cross(direction, off)) * 4 + Math.abs(dot(direction, off))
      if (cost < lowest - 1e-9) {
        lowest = cost
        best = place
      }
    }
  }
  return best
}

const makeArc = (
  start: Point,
  into: Point,
  end: Point,
  out: Point,
  radius: number,
  kind: CurveKind,
  pieces: number
) => {
  const turn = signedTurn(into, out)
  if (kind === 'cubic') {
    const length = (4 / 3) * Math.tan(Math.abs(turn) / 4) * radius
    const back = { x: -out.x, y: -out.y }
    return {
      knots: [],
      segments: [
        {
          kind,
          isChanged: true,
          handles: [
            roundHandle(move(start, into, length), [
              { point: start, direction: into },
            ]),
            roundHandle(move(end, back, length), [
              { point: end, direction: back },
            ]),
          ].map(makeHandle),
        },
      ] satisfies Segment[],
    }
  }
  const side = Math.sign(turn)
  const one = move(start, normalOf(into, side), radius)
  const other = move(end, normalOf(out, side), radius)
  const center = { x: (one.x + other.x) / 2, y: (one.y + other.y) / 2 }
  const at = (step: number) => {
    const direction = rotate(into, (turn * step) / pieces)
    return {
      direction,
      point: move(center, normalOf(direction, side), -radius),
    }
  }
  const handles = Array.from({ length: pieces }, (_, step) => {
    const from = step === 0 ? { point: start, direction: into } : at(step)
    const to =
      step === pieces - 1 ? { point: end, direction: out } : at(step + 1)
    const meet = meetLines(from.point, from.direction, to.point, to.direction)
    const place = move(from.point, from.direction, meet?.ahead ?? 0)
    return step === 0 || step === pieces - 1
      ? roundHandle(place, [
          step === 0
            ? { point: start, direction: into }
            : { point: end, direction: { x: -out.x, y: -out.y } },
        ])
      : roundPoint(place)
  })
  return {
    knots: handles.slice(0, -1).map(
      (handle, step): OnCurvePathNode => ({
        id: generateId('node'),
        kind: 'oncurve',
        // Halfway, so that it goes on smoothly.
        ...roundPoint({
          x: (handle.x + handles[step + 1]!.x) / 2,
          y: (handle.y + handles[step + 1]!.y) / 2,
        }),
        segmentType: 'quadratic',
        smooth: true,
      })
    ),
    segments: handles.map(
      (handle): Segment => ({
        kind,
        isChanged: true,
        handles: [makeHandle(handle)],
      })
    ),
  }
}

interface Place {
  start: Point
  into: Point
  end: Point
  out: Point
}

const placeArc = (contour: Contour, knot: number, fillet: Fillet): Place => {
  const before = previousSegment(contour, knot)!
  const read = (segment: number, share: number) => {
    const { on, direction } = readCurveEnd(curveOf(contour, segment), share)!
    return {
      point:
        contour.segments[segment]!.kind === 'line'
          ? roundOnLine(on, direction)
          : roundPoint(on),
      direction,
    }
  }
  const start = read(before, fillet.before)
  const end = read(knot, fillet.after)
  return {
    start: start.point,
    into: start.direction,
    end: end.point,
    out: end.direction,
  }
}

const rebuild = (
  contour: Contour,
  knotIndices: number[],
  places: Place[],
  { fillets, met }: Solution,
  kind: CurveKind,
  pieces: number[]
) => {
  const { path, knots, segments } = contour
  const count = segments.length
  const cornerAt = new Map(knotIndices.map((knot, index) => [knot, index]))
  const newKnots: OnCurvePathNode[] = []
  const newSegments: Segment[] = []
  const startIds: string[] = []
  const arcIds: string[][] = []
  const startOf = (knot: number): Point => {
    const index = cornerAt.get(knot)
    if (index === undefined) return knots[knot]!
    const before = previousSegment(contour, knot)!
    // The arc ends at a point that was there before.
    return met.has(before) && !cornerAt.has(before)
      ? knots[before]!
      : places[index]!.start
  }
  knots.forEach((knot, position) => {
    const index = cornerAt.get(position)
    const isGone = position < count && met.has(position)
    const nextPosition = (position + 1) % knots.length
    let last: OnCurvePathNode = knot
    if (index !== undefined) {
      const before = previousSegment(contour, position)!
      const reused =
        met.has(before) && !cornerAt.has(before) ? knots[before]! : knot
      const start = { ...reused, ...startOf(position), smooth: true }
      const { into, out, end } = places[index]!
      const to = isGone ? startOf(nextPosition) : end
      const arc = makeArc(
        start,
        into,
        to,
        out,
        fillets[index]!.radius,
        kind,
        pieces[index]!
      )
      newKnots.push(start, ...arc.knots)
      newSegments.push(...arc.segments)
      startIds[position] = start.id
      last = {
        id: generateId('node'),
        kind: 'oncurve',
        ...end,
        segmentType: kind,
        smooth: true,
      }
      arcIds[index] = [start.id, ...arc.knots.map(({ id }) => id), last.id]
    }
    if (isGone) return
    newKnots.push(last)
    if (position >= count) return
    const curve = curveOf(contour, position)
    const next = cornerAt.get(nextPosition)
    newSegments.push(
      takeRange(
        segments[position]!,
        curve,
        {
          from: index === undefined ? 0 : fillets[index]!.after,
          to: next === undefined ? 1 : fillets[next]!.before,
        },
        last,
        next === undefined ? curve.at(-1)! : places[next]!.start
      )
    )
  })
  knotIndices.forEach((position, index) => {
    if (!met.has(position)) return
    const next = (position + 1) % knots.length
    arcIds[index]!.splice(-1, 1, startIds[next] ?? knots[next]!.id)
  })
  return { contour: { path, knots: newKnots, segments: newSegments }, arcIds }
}

export const turnAt = (contour: Contour, knot: number) => {
  const tangents = readTangents(contour, knot)
  return tangents ? signedTurn(tangents.into, tangents.out) : 0
}

interface Wanted extends CornerTarget {
  // In the first contour, before anything was cut down.
  whole: number
}

interface Attempt extends Omit<RoundedContours, 'arcs'> {
  // What is left of the targets, with the radii that they got.
  rounded: Wanted[]
  // By master, then by corner.
  arcIds: string[][][]
}

const roundOnce = (
  contours: Contour[],
  targets: Wanted[],
  kind: CurveKind
): Attempt => {
  const [first] = contours
  const smooth = new Set(
    first!.knots.flatMap((_, knot) =>
      contours.every((contour) => readTangents(contour, knot)?.isSmooth)
        ? knot
        : []
    )
  )
  const indexOf = new Map(first!.knots.map(({ id }, index) => [id, index]))
  const open = new Set<number>()
  let active = targets.filter(({ knotId }) => {
    const knot = indexOf.get(knotId)
    return (
      knot !== undefined &&
      contours.every((contour) => {
        const turn = Math.abs(turnAt(contour, knot))
        return turn >= LEAST_TURN && turn <= MOST_TURN
      })
    )
  })
  let solutions: Solution[] = []
  while (active.length > 0) {
    const knots = active.map(({ knotId }) => indexOf.get(knotId)!)
    solutions = contours.map((contour, master) =>
      solveRadii(contour, {
        knots,
        radii: active.map(({ radii }) => radii[master]!),
        open,
        smooth,
      })
    )
    const hasRoom = (target: Wanted, index: number) =>
      contours.every((contour, master) => {
        const fillet = solutions[master]!.fillets[index]
        const knot = knots[index]!
        const before = previousSegment(contour, knot)!
        return (
          fillet &&
          fillet.radius >= LEAST_RADIUS &&
          fillet.radius >= Math.min(LEAST_CUT_RADIUS, target.whole * 0.9) &&
          (1 - fillet.before) * lengthOf(contour, before) >= LEAST_REACH &&
          fillet.after * lengthOf(contour, knot) >= LEAST_REACH
        )
      })
    const roomy = active.filter(hasRoom)
    if (roomy.length < active.length) {
      active = roomy
      continue
    }
    const openBefore = open.size
    first!.segments.forEach((_, segment) => {
      const met = solutions.filter((solution) => solution.met.has(segment))
      if (
        (met.length > 0 && met.length < contours.length) ||
        solutions.some((solution) => solution.short.has(segment))
      ) {
        open.add(segment)
      }
    })
    if (open.size === openBefore) break
  }
  const activeIds = new Set(active.map(({ knotId }) => knotId))
  const dropped = targets.flatMap(({ knotId }) =>
    activeIds.has(knotId) ? [] : knotId
  )
  if (active.length === 0)
    return {
      contours,
      rounded: [],
      arcIds: contours.map(() => []),
      joined: 0,
      tight: 0,
      dropped,
    }

  const knots = active.map(({ knotId }) => indexOf.get(knotId)!)
  const places = contours.map((contour, master) =>
    knots.map((knot, index) =>
      placeArc(contour, knot, solutions[master]!.fillets[index]!)
    )
  )
  const pieces = knots.map((_, index) =>
    Math.max(
      ...places.map((list) =>
        Math.ceil(
          Math.abs(signedTurn(list[index]!.into, list[index]!.out)) /
            QUADRATIC_TURN
        )
      )
    )
  )
  const results = contours.map((contour, master) =>
    rebuild(contour, knots, places[master]!, solutions[master]!, kind, pieces)
  )
  const cut = knots.filter((_, index) => {
    const { radius } = solutions[0]!.fillets[index]!
    return radius < active[index]!.whole * 0.97 - 0.5
  })
  // Where another master has more room, a short line stays in between.
  const meets = (segment: number) => {
    const one = knots.indexOf(segment)
    const other = knots.indexOf((segment + 1) % first!.knots.length)
    if (one < 0 || other < 0) return false
    const { fillets, met } = solutions[0]!
    const left = fillets[other]!.before - fillets[one]!.after
    return met.has(segment) || left * lengthOf(first!, segment) <= NEARLY_MET
  }
  const joined = cut.filter(
    (knot) => meets(knot) || meets(previousSegment(first!, knot)!)
  ).length
  return {
    contours: results.map(({ contour }) => contour),
    rounded: active.map((target, index) => ({
      ...target,
      radii: solutions.map(({ fillets }) => fillets[index]!.radius),
    })),
    arcIds: results.map(({ arcIds }) => arcIds),
    joined,
    tight: cut.length - joined,
    dropped,
  }
}

// Takes the same contour of every master.
export const roundCorners = (
  originals: Contour[],
  targets: CornerTarget[],
  kind: CurveKind
): RoundedContours => {
  let active = targets.map((target) => ({ ...target, whole: target.radii[0]! }))
  const given: string[] = []
  const unmerged = new Set<string>()
  for (let attempt = 1; ; attempt += 1) {
    const { contours, merged } = mergeNearPoints(
      originals,
      active.flatMap(({ knotId }) => (unmerged.has(knotId) ? [] : knotId)),
      (knotId) => {
        const { whole } = active.find((target) => target.knotId === knotId)!
        const knot = originals[0]!.knots.findIndex(({ id }) => id === knotId)
        return whole * Math.tan(Math.abs(turnAt(originals[0]!, knot)) / 2)
      }
    )
    const result = roundOnce(contours, active, kind)
    const lost = result.dropped.filter((knotId) => merged.has(knotId))
    if (lost.length > 0) {
      lost.forEach((knotId) => unmerged.add(knotId))
      continue
    }
    const { rounded, arcIds, joined, tight } = result
    const crossed = result.contours.map((contour, master) =>
      listCrossedKnots(contours[master]!, contour)
    )
    const tooLarge = new Set(
      rounded.flatMap(({ knotId }, index) =>
        crossed.some((knots, master) =>
          arcIds[master]![index]!.some((id) => knots.has(id))
        )
          ? knotId
          : []
      )
    )
    if (tooLarge.size === 0) {
      const clean = dropDoubledPoints(result.contours, arcIds)
      return {
        contours: clean.contours,
        arcs: clean.arcIds[0]!,
        joined,
        tight,
        dropped: [...given, ...result.dropped],
      }
    }
    // Arcs on both sides of a narrow place would cut through each other.
    if (attempt < ATTEMPTS) {
      active = active.map((target) => {
        const got = rounded.find(({ knotId }) => knotId === target.knotId)
        return got && tooLarge.has(target.knotId)
          ? { ...target, radii: got.radii.map((radius) => radius * SMALLER) }
          : target
      })
    } else {
      given.push(...tooLarge)
      active = active.filter(({ knotId }) => !tooLarge.has(knotId))
    }
  }
}
