import type { PathNode } from '@/domain'
import { generateId } from '@/domain/glyphGeometry'
import {
  distance,
  findTurns,
  pointAt,
  endDirection,
  roundHandle,
  roundPoint,
  splitAt,
  startDirection,
  turnBetween,
  type Axis,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import {
  listCurves,
  moveHandle,
  nextKnot,
  type Contour,
  type Segment,
} from '@/lib/curves/contour'

// How far a curve must pass its neighbouring points; less is only rounding.
const MIN_BULGE = 1
const MIN_LENGTH = 4
const MIN_STEP = 0.02
// In degrees.
const MAX_TURN = 2.5

interface Extreme {
  t: number
  // A cubic curve has one highest and one lowest turn per axis at most.
  key: string
  bulge: number
}

const findAxisExtremes = (curve: Curve, axis: Axis): Extreme[] => {
  const start = curve[0]![axis]
  const end = curve.at(-1)![axis]
  let turns = findTurns(curve, axis).map((t) => ({
    t,
    value: pointAt(curve, t)[axis],
  }))
  if (
    turns.length === 2 &&
    Math.abs(turns[0]!.value - turns[1]!.value) < MIN_BULGE
  ) {
    return []
  }
  const bulgeOf = (index: number) => {
    const { value } = turns[index]!
    return Math.min(
      Math.abs(value - (turns[index - 1]?.value ?? start)),
      Math.abs(value - (turns[index + 1]?.value ?? end))
    )
  }
  turns = turns.filter((_, index) => bulgeOf(index) >= MIN_BULGE)
  return turns.map(({ t, value }, index) => ({
    t,
    key: `${axis}${value > (turns[index - 1]?.value ?? start) ? '+' : '-'}`,
    bulge: bulgeOf(index),
  }))
}

export const findExtremes = (curve: Curve): Extreme[] => {
  if (curve.length < 3) return []
  return [
    ...findAxisExtremes(curve, 'x'),
    ...findAxisExtremes(curve, 'y'),
  ].filter(({ t }) => {
    const point = pointAt(curve, t)
    return (
      distance(point, curve[0]!) >= MIN_LENGTH &&
      distance(point, curve.at(-1)!) >= MIN_LENGTH
    )
  })
}

// Where to cut the same curve of every master. One without an extreme is cut
// at about the same place, so that all keep the same number of points.
const listCuts = (curves: Curve[]): number[][] => {
  const extremes = curves.map(findExtremes)
  const keys = new Set(extremes.flat().map(({ key }) => key))
  const candidates = [...keys].map((key) => {
    const own = extremes.map((list) => list.find((item) => item.key === key))
    const found = own.filter((item) => item !== undefined)
    const mean = found.reduce((sum, { t }) => sum + t, 0) / found.length
    return {
      own: own.map(Boolean),
      ts: own.map((item) => item?.t ?? mean),
      bulge: Math.max(...found.map(({ bulge }) => bulge)),
    }
  })
  const accepted: typeof candidates = []
  for (const candidate of candidates.sort((a, b) => b.bulge - a.bulge)) {
    const fits = accepted.every((other) => {
      const isBefore = candidate.ts[0]! < other.ts[0]!
      return curves.every((curve, master) => {
        const t = candidate.ts[master]!
        const otherT = other.ts[master]!
        const isApart =
          !(candidate.own[master] && other.own[master]) ||
          distance(pointAt(curve, t), pointAt(curve, otherT)) >= MIN_LENGTH
        return (
          t < otherT === isBefore && Math.abs(t - otherT) >= MIN_STEP && isApart
        )
      })
    })
    if (fits) accepted.push(candidate)
  }
  while (accepted.length > 0) {
    const inOrder = accepted.toSorted((a, b) => a.ts[0]! - b.ts[0]!)
    const cuts = curves.map((_, master) => inOrder.map(({ ts }) => ts[master]!))
    if (curves.every((curve, master) => isFlat(curve, cuts[master]!))) {
      return cuts
    }
    // Rounding would make a corner here; the weakest extreme is last.
    accepted.pop()
  }
  return curves.map(() => [])
}

const cutCurve = (curve: Curve, cuts: number[]): Curve[] => {
  if (cuts.length === 0) return [curve]
  const pieces: Curve[] = []
  let rest = curve
  let done = 0
  for (const cut of cuts) {
    const [piece, next] = splitAt(rest, (cut - done) / (1 - done))
    pieces.push(piece)
    rest = next
    done = cut
  }
  pieces.push(rest)
  return pieces.map((piece, index) => {
    const from = index === 0 ? piece[0]! : roundPoint(piece[0]!)
    const isLast = index === pieces.length - 1
    const to = isLast ? piece.at(-1)! : roundPoint(piece.at(-1)!)
    const out = startDirection(piece)
    const into = endDirection(piece)
    const starts = out ? [{ point: from, direction: out }] : []
    const ends = into ? [{ point: to, direction: into }] : []
    const handles = piece.slice(1, -1)
    return [
      from,
      ...handles.map((handle, at) =>
        roundHandle(handle, [
          ...(at === 0 ? starts : []),
          ...(at === handles.length - 1 ? ends : []),
        ])
      ),
      to,
    ]
  })
}

const isFlat = (curve: Curve, cuts: number[]) => {
  const pieces = cutCurve(curve, cuts)
  const isSame = (one: Point | null, other: Point | null) =>
    turnBetween(one, other) <= MAX_TURN
  return (
    isSame(startDirection(curve), startDirection(pieces[0]!)) &&
    isSame(endDirection(curve), endDirection(pieces.at(-1)!)) &&
    pieces.slice(1).every((piece, index) => {
      const into = endDirection(pieces[index]!)
      return isSame(into && { x: -into.x, y: -into.y }, startDirection(piece))
    })
  )
}

// Cuts are by curve of the segment.
export const cutSegment = (
  contour: Contour,
  index: number,
  curves: Curve[],
  cuts: number[][]
) => {
  const { kind, handles } = contour.segments[index]!
  const knots: Contour['knots'] = [contour.knots[index]!]
  const segments: Segment[] = []
  let pending: PathNode[] = []
  const addKnot = ({ x, y }: Point) => {
    segments.push({ kind, handles: pending, isChanged: true })
    pending = []
    knots.push({
      id: generateId('node'),
      kind: 'oncurve',
      x,
      y,
      segmentType: kind === 'cubic' ? 'cubic' : 'quadratic',
      smooth: true,
    })
  }
  curves.forEach((curve, curveIndex) => {
    const pieces = cutCurve(curve, cuts[curveIndex]!)
    const originals =
      kind === 'cubic'
        ? [handles[0], handles[1]]
        : [handles[curveIndex], undefined]
    pieces.forEach((piece, pieceIndex) => {
      const isLast = pieceIndex === pieces.length - 1
      piece.slice(1, -1).forEach((handle, handleIndex, all) => {
        const original =
          pieceIndex === 0 && handleIndex === 0
            ? originals[0]
            : isLast && handleIndex === all.length - 1
              ? originals[1]
              : undefined
        pending.push(moveHandle(original, handle))
      })
      // A point halfway between two handles is lost when one of them moves.
      const mustKeepJoint =
        isLast &&
        curveIndex < curves.length - 1 &&
        (pieces.length > 1 || cuts[curveIndex + 1]!.length > 0)
      if (!isLast || mustKeepJoint) addKnot(piece.at(-1)!)
    })
  })
  segments.push({ kind, handles: pending, isChanged: true })
  return { knots, segments }
}

// Takes the same contour of every master.
export const addExtremes = (
  contours: Contour[],
  isIncluded: (segment: number) => boolean = () => true
) => {
  const count = contours[0]!.segments.length
  let added = 0
  const results = contours.map(() => ({
    knots: [] as Contour['knots'],
    segments: [] as Segment[],
  }))
  for (let index = 0; index < count; index += 1) {
    const { kind } = contours[0]!.segments[index]!
    const curves =
      isIncluded(index) && (kind === 'cubic' || kind === 'quadratic')
        ? contours.map((contour) => listCurves(contour, index))
        : null
    // By curve and then by master.
    const cuts = curves?.[0]!.map((_, curveIndex) =>
      listCuts(curves.map((list) => list[curveIndex]!))
    )
    const cutCount = cuts?.reduce((sum, [first]) => sum + first!.length, 0) ?? 0
    added += cutCount
    const hasCuts = cutCount > 0
    contours.forEach((contour, master) => {
      const result = results[master]!
      const { knots, segments } = hasCuts
        ? cutSegment(
            contour,
            index,
            curves![master]!,
            cuts!.map((list) => list[master]!)
          )
        : {
            knots: [contour.knots[index]!],
            segments: [contour.segments[index]!],
          }
      result.knots.push(...knots)
      result.segments.push(...segments)
    })
  }
  if (added === 0) return null
  const changed = contours.map((contour, master): Contour => {
    const { knots, segments } = results[master]!
    return {
      path: contour.path,
      knots: contour.path.closed
        ? knots
        : [...knots, nextKnot(contour, count - 1)],
      segments,
    }
  })
  return { contours: changed, added }
}
