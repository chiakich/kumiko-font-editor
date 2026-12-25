import type { PathNode, PathSegmentType } from '@/domain'
import { createOffCurveNode, createOnCurveNode, generateId } from '@/domain'
import {
  cross,
  directionOf,
  distance,
  dot,
  endDirection,
  findTurns,
  mix,
  pointAt,
  roundPoint,
  splitAt,
  startDirection,
  subtract,
  turnBetween,
  type Curve,
  type Point,
} from '@/lib/curves/bezier'
import { fitCubicToSpan } from '@/lib/curves/fitSpan'
import { searchSpan } from '@/lib/curves/searchSpan'
import {
  getQuadraticControls,
  splitIntoControls,
  type Cubic,
} from '@/lib/fontFormats/cubicToQuadratic'
import {
  alignPieces,
  cutAtKnots,
  splitInMiddle,
} from '@/lib/strokes/alignSides'
import type { Stroke } from '@/lib/strokes/stroke'
import { directionAt } from '@/lib/strokes/strokeLine'
import {
  along,
  leftOf,
  reverse,
  type Section,
  type Side,
  type SidePoint,
} from '@/lib/strokes/sides'
import {
  markExtremes,
  snapToAxis,
  traceSections,
} from '@/lib/strokes/strokeSides'

const TOLERANCE = 1
const SMOOTH_TURN = 6
const STRAIGHT_TURN = 0.75
export const KAPPA = 0.5522847498307936

const isLine = (curve: Curve) => curve.length === 2

const isStraight = (points: SidePoint[]) => {
  const start = points[0]!
  const chord = directionOf(start, points.at(-1)!)
  return (
    !chord ||
    points.every(
      (point) =>
        turnBetween(chord, point.direction) < STRAIGHT_TURN &&
        Math.abs(cross(chord, subtract(point, start))) < 0.5
    )
  )
}

// Exact enough between points this close.
const traceSpan = (points: SidePoint[]): Curve[] =>
  points.slice(1).flatMap((to, index) => {
    const from = points[index]!
    const third = distance(from, to) / 3
    return third > 1e-3
      ? [
          [
            from,
            along(from, from.direction, third),
            along(to, to.direction, -third),
            to,
          ],
        ]
      : []
  })

const roundEnds = (points: SidePoint[]) =>
  points.map((point, index) =>
    index === 0 || index === points.length - 1
      ? { ...point, ...roundPoint(point) }
      : point
  )

// The same piece of the outline in each master, all lines or all curves.
type Piece = Curve[]

const asPiece = (curves: Curve[]): Piece =>
  curves.every(isLine) || !curves.some(isLine)
    ? curves
    : curves.map((curve) => {
        if (!isLine(curve)) return curve
        const [start, end] = curve as [Point, Point]
        return [
          start,
          roundPoint(mix(start, end, 1 / 3)),
          roundPoint(mix(start, end, 2 / 3)),
          end,
        ]
      })

const fitRoughly = (span: Curve[], start: SidePoint, end: SidePoint): Curve => {
  const handles = searchSpan(span, { kind: 'cubic', count: 2, turnOf: () => 0 })
  const chord = distance(start, end)
  const isClose =
    handles &&
    distance(start, handles[0]!) <= chord &&
    distance(end, handles[1]!) <= chord
  // Handles that long make a thorn.
  return isClose ? [start, ...handles, end] : [start, end]
}

interface Splitting {
  split: (masters: SidePoint[][]) => ReturnType<typeof splitInMiddle>[]
  most: number
}

const IN_MIDDLE: Splitting = {
  split: (masters) => masters.map(splitInMiddle),
  most: 3,
}

const SPLITS = [0.15, 0.3, 0.4, 0.5, 0.6, 0.7, 0.85]
const MAX_TRIED = 24

const thinOut = (points: SidePoint[]) => {
  const step = Math.ceil(points.length / MAX_TRIED)
  return points.filter(
    (_, index) => index % step === 0 || index === points.length - 1
  )
}

// Slower than the middle, but takes fewer pieces.
const splitWhereBest: Splitting['split'] = (masters) => {
  const errorOf = (points: SidePoint[]) =>
    isStraight(points)
      ? 0
      : (fitCubicToSpan(traceSpan(thinOut(points)))?.error ?? Infinity)
  const tries = SPLITS.map((share) => {
    const halves = masters.map((points) => {
      const at = Math.round((points.length - 1) * share)
      return [points.slice(0, at + 1), points.slice(at)] as const
    })
    return { halves, error: Math.max(...halves.flat().map(errorOf)) }
  })
  return tries.reduce((best, next) => (next.error < best.error ? next : best))
    .halves
}

// A small round end at a long side takes a few more.
const WHERE_BEST: Splitting = { split: splitWhereBest, most: 6 }

const fitSpan = (
  traces: SidePoint[][],
  splitting: Splitting,
  splits = 0
): Piece[] => {
  const masters = traces.map((trace) => {
    const points = roundEnds(trace)
    const isFlat = points.length < 3 || isStraight(points)
    const span = isFlat ? [] : traceSpan(points)
    return { points, isFlat, span, fit: isFlat ? null : fitCubicToSpan(span) }
  })
  const isGood = masters.every(
    ({ isFlat, fit }) => isFlat || (fit && fit.error <= TOLERANCE)
  )
  const canSplit = masters.every(
    ({ points, isFlat }) => isFlat || points.length > 5
  )
  if (!isGood && splits < splitting.most && canSplit) {
    const halves = splitting.split(masters.map(({ points }) => points))
    return [0, 1].flatMap((half) =>
      fitSpan(
        halves.map((parts) => parts[half]!),
        splitting,
        splits + 1
      )
    )
  }
  return [
    asPiece(
      masters.map(({ points, isFlat, span, fit }) => {
        const [start, end] = [points[0]!, points.at(-1)!]
        if (isFlat) return [start, end]
        return fit?.curve ?? fitRoughly(span, start, end)
      })
    ),
  ]
}

const fitSides = (sides: Side[], splitting = IN_MIDDLE): Piece[] =>
  sides.every((side) => side.isStraight)
    ? [
        sides.map(({ points }) => [
          roundPoint(points[0]!),
          roundPoint(points.at(-1)!),
        ]),
      ]
    : cutAtKnots(sides.map(({ points }) => points)).flatMap((span) =>
        fitSpan(span, splitting)
      )

const reversePieces = (pieces: Piece[]) =>
  pieces.map((piece) => piece.map((curve) => curve.toReversed())).toReversed()

const CAP_STEPS = 10

const traceCurve = (curve: Curve, start: number): SidePoint[] => {
  const places = Array.from(
    { length: CAP_STEPS + 1 },
    (_, step) => step / CAP_STEPS
  )
  return [...places, ...findTurns(curve, 'x'), ...findTurns(curve, 'y')]
    .sort((left, right) => left - right)
    .map((t) => {
      const direction = snapToAxis(directionAt(curve, t))
      return {
        ...pointAt(curve, t),
        u: start + t,
        direction,
        heading: direction,
      }
    })
}

// From one side around the end of the line to the other.
const traceRoundEnd = (
  into: Curve,
  out: Curve,
  end: SidePoint,
  isStart: boolean
): Side => {
  const forward = isStart ? reverse(end.direction) : end.direction
  const across = leftOf(forward)
  const from = into.at(-1)!
  const to = out[0]!
  const reachOf = (side: Point) =>
    KAPPA * Math.max(0, dot(subtract(end, side), forward))
  const halfOf = (side: Point) =>
    KAPPA * Math.abs(dot(subtract(end, side), across))
  const points = [
    ...traceCurve(
      [
        from,
        along(
          from,
          reverse(endDirection(into) ?? reverse(forward)),
          reachOf(from)
        ),
        along(end, across, -halfOf(from)),
        end,
      ],
      0
    ),
    ...traceCurve(
      [
        end,
        along(end, across, halfOf(to)),
        along(
          to,
          reverse(startDirection(out) ?? reverse(forward)),
          reachOf(to)
        ),
        to,
      ],
      1
    ).slice(1),
  ]
  return { points: markExtremes(points), isStraight: false }
}

const closeGaps = (pieces: Piece[]) =>
  pieces.flatMap((piece, index) => {
    const before = pieces[index - 1]
    const gap = before?.map((curve, master) => [
      curve.at(-1)!,
      piece[master]![0]!,
    ])
    return gap ? [gap, piece] : [piece]
  })

const MIN_PIECE = 3

const sizeOf = (curve: Curve) => distance(curve[0]!, curve.at(-1)!)

// Moving an end by a unit or two is not seen, unless a level line gets slanted.
const canMoveEnd = (curve: Curve, from: Point, to: Point) =>
  sizeOf(curve) > 4 * MIN_PIECE &&
  (!isLine(curve) ||
    turnBetween(directionOf(from, to), directionOf(curve[0]!, curve[1]!)) < 1)

// At a tight bend two points can end up right next to each other.
const joinTinyPieces = (row: Piece[]): Piece[] => {
  const pieces = [...row]
  for (let index = pieces.length - 1; index >= 0; index -= 1) {
    const piece = pieces[index]!
    if (!piece.every((curve) => sizeOf(curve) < MIN_PIECE)) continue
    const canMove = (other: Piece | undefined) =>
      other?.every((curve, master) =>
        canMoveEnd(curve, piece[master]![0]!, piece[master]!.at(-1)!)
      )
    const before = pieces[index - 1]
    const after = pieces[index + 1]
    if (canMove(after)) {
      pieces[index + 1] = after!.map((curve, master) =>
        curve.with(0, piece[master]![0]!)
      )
    } else if (canMove(before)) {
      pieces[index - 1] = before!.map((curve, master) =>
        curve.with(-1, piece[master]!.at(-1)!)
      )
    } else continue
    pieces.splice(index, 1)
  }
  return pieces
}

const fitRow = (masters: Section[][], side: 'left' | 'right') => {
  const pieces: Piece[] = []
  for (const index of masters[0]!.keys()) {
    const sides = alignPieces(masters.map((sections) => sections[index]![side]))
    if (!sides) return null
    pieces.push(...sides.flatMap((piece) => fitSides(piece)))
  }
  return joinTinyPieces(closeGaps(pieces))
}

const makeOutline = (masters: Section[][], isRound: boolean) => {
  const right = fitRow(masters, 'right')
  const back = fitRow(masters, 'left')
  if (!right || !back) return null
  const left = reversePieces(back)
  const endOf = (into: Piece, out: Piece, isStart: boolean): Piece[] | null => {
    const ends = masters.map((sections) =>
      isStart
        ? { at: sections[0]!.start, half: sections[0]!.startHalf }
        : { at: sections.at(-1)!.end, half: sections.at(-1)!.endHalf }
    )
    const isWide = ends.map(({ half }) => isRound && half >= 1)
    if (isWide.some((value) => value !== isWide[0])) return null
    return isWide[0]
      ? fitSides(
          ends.map(({ at }, master) =>
            traceRoundEnd(into[master]!, out[master]!, at, isStart)
          )
        )
      : [into.map((curve, master) => [curve.at(-1)!, out[master]![0]!])]
  }
  const end = endOf(right.at(-1)!, left[0]!, false)
  const start = endOf(left.at(-1)!, right[0]!, true)
  return end && start && joinPieces([...right, ...end, ...left, ...start])
}

const isOnLine = (from: Point, point: Point, to: Point) => {
  const chord = directionOf(from, to)
  const into = directionOf(from, point)
  const out = directionOf(point, to)
  return (
    Boolean(chord && into && out) &&
    turnBetween(into, out) < 90 &&
    Math.abs(cross(chord!, { x: point.x - from.x, y: point.y - from.y })) < 0.6
  )
}

const isShort = (from: Point, to: Point) => distance(from, to) < 0.5

const isMissing = (curve: Curve) => isShort(curve[0]!, curve.at(-1)!)

const MIN_LENT = 4
const MAX_LENT = 10

// Where one master has nothing for a piece, it takes a bit of the next one.
const lendPieces = (all: Piece[]): Piece[] | null => {
  const pieces = all.map((piece) => [...piece])
  for (const [index, piece] of pieces.entries()) {
    for (const master of piece.keys()) {
      if (!isMissing(piece[master]!)) continue
      const places = [index + 1, index + pieces.length - 1].map(
        (place) => place % pieces.length
      )
      const lengths = places.map((place) => {
        const curve = pieces[place]![master]!
        return distance(curve[0]!, curve.at(-1)!)
      })
      const isNext = lengths[0]! >= Math.min(lengths[1]!, 4 * MAX_LENT)
      const length = lengths[isNext ? 0 : 1]!
      if (length < 2 * MIN_LENT) return null
      const place = places[isNext ? 0 : 1]!
      const t = Math.min(MAX_LENT / length, 0.5)
      const [first, second] = splitAt(
        pieces[place]![master]!,
        isNext ? t : 1 - t
      ).map((curve) => curve.map(roundPoint)) as [Curve, Curve]
      const [lent, rest] = isNext ? [first, second] : [second, first]
      const isOther = piece.some((curve) => !isLine(curve))
      piece[master] = isOther ? lent : [lent[0]!, lent.at(-1)!]
      pieces[place]![master] = rest
    }
  }
  return pieces.map(asPiece)
}

// Closes the gaps between the pieces and leaves out points that say nothing.
// Null when the masters have too little in common.
const joinPieces = (all: Piece[]): Piece[] | null => {
  const isOneLine = (into: Piece, out: Piece) =>
    into.every(
      (curve, master) =>
        isLine(curve) &&
        isLine(out[master]!) &&
        isOnLine(curve[0]!, out[master]![0]!, out[master]![1]!)
    )
  const merge = (into: Piece, out: Piece): Piece =>
    into.map((curve, master) => [curve[0]!, out[master]![1]!])
  const pieces: Piece[] = []
  for (const piece of lendPieces(
    closeGaps(all).filter((one) => !one.every(isMissing))
  ) ?? []) {
    const before = pieces.at(-1)
    if (before && isOneLine(before, piece)) {
      pieces[pieces.length - 1] = merge(before, piece)
    } else {
      pieces.push(piece)
    }
  }
  if (pieces.length > 3 && isOneLine(pieces.at(-1)!, pieces[0]!)) {
    pieces[0] = merge(pieces.pop()!, pieces[0]!)
  }
  return pieces
}

const isSmoothAt = (into: Curve, out: Curve) => {
  if (isLine(into) && isLine(out)) return false
  const back = endDirection(into)
  return (
    turnBetween(back && { x: -back.x, y: -back.y }, startDirection(out)) <
    SMOOTH_TURN
  )
}

// As many as the master that needs the most.
const getControls = (piece: Piece): Point[][] => {
  const cubics = piece as Cubic[]
  const own = cubics.map((cubic) => getQuadraticControls(cubic, TOLERANCE))
  const count = Math.max(...own.map(({ length }) => length))
  return own.map((controls, master) =>
    (controls.length === count
      ? controls
      : splitIntoControls(cubics[master]!, count)
    ).map(roundPoint)
  )
}

const makeNodes = (pieces: Piece[], kind: 'cubic' | 'quadratic') => {
  const masters: PathNode[][] = pieces[0]!.map(() => [])
  pieces.forEach((piece, index) => {
    const into = pieces.at(index - 1)!
    const segmentType: PathSegmentType = isLine(into[0]!) ? 'line' : kind
    const handles =
      kind === 'quadratic' && !isLine(piece[0]!)
        ? getControls(piece)
        : piece.map((curve) => curve.slice(1, -1))
    piece.forEach((curve, master) => {
      const { x, y } = curve[0]!
      const isSmooth = isSmoothAt(into[master]!, curve)
      masters[master]!.push(
        createOnCurveNode(generateId('node'), x, y, segmentType, isSmooth),
        ...handles[master]!.map((handle) =>
          createOffCurveNode(generateId('node'), handle.x, handle.y)
        )
      )
    })
  })
  return masters
}

export interface OutlineOptions {
  kind: 'cubic' | 'quadratic'
}

// A closed contour out of its sides, each running on where the last one ends.
export const outlineSides = (
  sides: Side[],
  { kind, isClockwise }: OutlineOptions & { isClockwise?: boolean }
): PathNode[] | null => {
  const pieces = joinPieces(
    joinTinyPieces(sides.flatMap((side) => fitSides([side], WHERE_BEST)))
  )
  if (!pieces || pieces.length < 2) return null
  return makeNodes(isClockwise ? reversePieces(pieces) : pieces, kind)[0]!
}

// A closed contour of curves that are known already.
export const outlineCurves = (
  curves: Curve[],
  { kind, isClockwise }: OutlineOptions & { isClockwise?: boolean }
): PathNode[] => {
  const pieces = curves.map((curve): Piece => [curve.map(roundPoint)])
  return makeNodes(isClockwise ? reversePieces(pieces) : pieces, kind)[0]!
}

// One stroke as it is in several masters, with the same points in all of them.
// Null when there is no line to speak of, or when they are too different.
export const outlineStrokes = (
  strokes: Stroke[],
  { kind }: OutlineOptions
): PathNode[][] | null => {
  const { cut, isClockwise } = strokes[0]!
  const draw = (keepsPoints: boolean) => {
    const masters = traceSections(strokes, keepsPoints)
    const outline =
      masters?.[0]?.length && makeOutline(masters, cut === 'round')
    return outline && outline.length >= 3 ? outline : null
  }
  // Masters that fit are worth more than the point of a corner.
  const outline = draw(true) ?? (strokes.length > 1 ? draw(false) : null)
  if (!outline) return null
  return makeNodes(isClockwise ? reversePieces(outline) : outline, kind)
}

export const outlineStroke = (
  stroke: Stroke,
  options: OutlineOptions
): PathNode[] | null => outlineStrokes([stroke], options)?.[0] ?? null
