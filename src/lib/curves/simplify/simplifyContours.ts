import type { OnCurvePathNode, PathNode } from '@/domain'
import { generateId } from '@/domain/glyphGeometry'
import {
  cross,
  directionOf,
  distance,
  dot,
  subtract,
  turnBetween,
  type Point,
} from '@/lib/curves/bezier'
import { makeHandle, type Contour, type Segment } from '@/lib/curves/contour'
import {
  fitPoints,
  measureFit,
  type CurveKind,
} from '@/lib/curves/simplify/fitPoints'
import {
  readExtremes,
  readMarks,
  type Marks,
} from '@/lib/curves/simplify/marks'
import { TOUCHING_ROOM } from '@/lib/curves/simplify/room'
import { readPicture } from '@/lib/curves/simplify/stairs'
import {
  listTurningLines,
  middleWay,
  readTrail,
  wayInto,
  wayOut,
  wrap,
  type Trail,
} from '@/lib/curves/simplify/trail'

const MAX_FITTED = 32
const FEW_CANDIDATES = 9
const MANY_CANDIDATES = 24
const MAX_QUADRATICS = 4
// A line must be closer than a curve, as it takes away what bends slightly.
const LINE_SHARE = 0.6
const MAX_LINE_ERROR = 0.8
const CURVE_AS_LINE = 0.25
// In a picture, level or upright.
const LEAST_SURE_LINE = 30
// The ends of a line on whole units may lie that far before its points.
const MOST_BEYOND = 1
// Of the noise, how far the dots may lie beside a line. The ends of a straight
// edge move to whole units too.
const DOTS = 1.35
const STRAIGHT_DOTS = 1.2
const ROUNDED = 0.7
// Many points on whole units are a little off themselves.
const MOST_WORTH = 1.5
const OWN_WAY_REACH = 7
const MAX_KINK = 2
// Sine of the angle.
const NEARLY_LEVEL = 0.17
// Of the tolerance, for a curve that also takes in a straight part.
const OVER_LINE_SHARE = 0.35

interface Ways {
  into: Point | null
  out: Point | null
}

interface Section {
  // Places, counted on past the last one.
  from: number
  to: number
  isStraight: boolean
  isHeld: boolean
}

interface Piece {
  from: number
  to: number
  // By master; none for a line.
  handles: Point[][]
  error: number
}

interface Fit {
  // By master.
  handles: Point[][]
  errors: number[]
}

export interface SimplifyOptions {
  // Of the curves that take the place of lines.
  fallbackKind: CurveKind
  // Segments to leave alone.
  isHeld?: (segment: number) => boolean
  // How far the outline of a master may move at its points.
  readRoom?: (master: number, points: Point[]) => number
}

// The outline for a tolerance, or null if it needs all of its points.
export type Simplify = (tolerance: number) => SimplifiedContours | null

export interface SimplifiedContours {
  // One per master.
  contours: Contour[]
  // How far the farthest of the old points is from the new outline.
  error: number
}

const pickKind = (contours: Contour[], fallback: CurveKind): CurveKind => {
  const kinds = contours.flatMap(({ segments }) =>
    segments.map(({ kind }) => kind)
  )
  return kinds.includes('quadratic')
    ? 'quadratic'
    : kinds.includes('cubic')
      ? 'cubic'
      : fallback
}

const thin = (points: Point[]) => {
  if (points.length <= MAX_FITTED) return points
  const share = (points.length - 1) / (MAX_FITTED - 1)
  return Array.from(
    { length: MAX_FITTED },
    (_, index) => points[Math.round(index * share)]!
  )
}

const lineError = (points: Point[]) => {
  const [start, end] = [points[0]!, points.at(-1)!]
  const way = directionOf(start, end)
  if (!way) return Infinity
  const length = distance(start, end)
  let most = 0
  for (const point of points) {
    const gap = subtract(point, start)
    const ahead = dot(way, gap)
    const beyond = Math.max(-ahead, ahead - length)
    if (beyond > MOST_BEYOND) return Infinity
    most = Math.max(most, Math.abs(cross(way, gap)), beyond)
  }
  return most
}

export const countNodes = ({ knots, segments }: Contour) =>
  segments.reduce((sum, { handles }) => sum + handles.length, knots.length)

export const prepareSimplify = (
  originals: Contour[],
  { fallbackKind, isHeld, readRoom }: SimplifyOptions
): Simplify | null => {
  const levelled =
    originals.length === 1 && !isHeld ? readPicture(originals[0]!) : null
  const contours = levelled ? [levelled.contour] : originals
  const [first] = contours
  if (!first?.segments.length) return null
  const kind = pickKind(contours, fallbackKind)
  const halved = new Set(contours.flatMap(listTurningLines))
  const trails = contours.map((contour) => readTrail(contour, halved))
  const [trail] = trails as [Trail]
  const count = trail.places.length
  const { closed } = trail
  const stepCount = trail.steps.length
  if (stepCount < 3 || trails.some(({ steps }) => steps.length !== stepCount)) {
    return null
  }
  const marks = trails.map((one) => readMarks(one, levelled?.noise))
  const corners = [...new Set(marks.flatMap((mark) => [...mark.corners]))].sort(
    (one, other) => one - other
  )
  trails.forEach((one, master) => readExtremes(one, corners, marks[master]!))

  // Where a knot will be: a new one goes on whole units.
  const endAt = (master: number, place: number): Point => {
    const at = wrap(place, count)
    const { x, y } = trails[master]!.places[at]!
    return trail.knots[at] === null || levelled
      ? { x: Math.round(x), y: Math.round(y) }
      : { x, y }
  }

  const pointsBetween = (master: number, from: number, to: number) => {
    const { places, steps } = trails[master]!
    const points: Point[] = [endAt(master, from)]
    for (let at = from; at < to; at += 1) {
      points.push(...steps[wrap(at, stepCount)]!.inner)
      points.push(
        at + 1 < to ? places[wrap(at + 1, count)]! : endAt(master, to)
      )
    }
    return points
  }

  // What splits the outline for good.
  const hard = new Set(corners)
  const held = new Set<number>()
  trail.steps.forEach(({ segment, curve }, step) => {
    const handles = first.segments[segment]!
    if (
      isHeld?.(segment) ||
      handles.kind === 'other' ||
      curve.every((point) => distance(point, curve[0]!) < 1e-9)
    ) {
      held.add(step)
      hard.add(step)
      hard.add(wrap(step + 1, count))
    }
  })
  contours.forEach(({ knots }) =>
    trail.knots.forEach((knot, place) => {
      if (knot !== null && knots[knot]!.name) hard.add(place)
    })
  )
  const isStraightEverywhere = (from: number, to: number) =>
    trails.every(
      (_, master) =>
        lineError(pointsBetween(master, from, to)) <=
        Math.max(MAX_LINE_ERROR, marks[master]!.noise * DOTS)
    )
  const straights = marks[0]!.straights.filter(
    ({ from, to }) =>
      (trails.length === 1 || isStraightEverywhere(from, to)) &&
      !Array.from({ length: to - from }, (_, index) => from + index).some(
        (step) =>
          held.has(wrap(step, stepCount)) ||
          (step > from && hard.has(wrap(step, count)))
      )
  )
  const soft = new Set<number>()
  const onStraight = new Set<number>()
  for (const { from, to } of straights) {
    for (const end of [from, to]) {
      if (!hard.has(wrap(end, count))) soft.add(wrap(end, count))
    }
    for (let at = from; at <= to; at += 1) onStraight.add(wrap(at, count))
  }
  const levels = marks.map(({ extremes, aligned }: Marks, master) => {
    const found = new Map<number, 'x' | 'y'>()
    for (const { place, axis } of extremes) {
      found.set(wrap(place, count), axis === 'x' ? 'y' : 'x')
    }
    for (const place of aligned) {
      const way = wayOut(trails[master]!.steps[place]!)!.direction
      found.set(place, Math.abs(way.x) > Math.abs(way.y) ? 'x' : 'y')
    }
    return found
  })
  levels.forEach((found, master) => {
    for (const place of found.keys()) {
      if (onStraight.has(place)) continue
      // Another master may turn a little earlier or later.
      if (master > 0 && levels[0]!.size > 0 && marks[0]!.extremes.length > 0) {
        continue
      }
      hard.add(place)
    }
  })

  // A box with round corners has nothing but ends of straight edges.
  if (hard.size === 0 && soft.size > 0) hard.add(Math.min(...soft))

  // Only the part that touches another outline has to stay just so.
  if (readRoom) {
    const isTight = trail.steps.map((_, step) =>
      trails.some(
        (_, master) =>
          readRoom(master, pointsBetween(master, step, step + 1)) <=
          TOUCHING_ROOM
      )
    )
    isTight.forEach((tight, step) => {
      if (!closed && step === 0) return
      if (tight === isTight[wrap(step - 1, stepCount)]) return
      if (!onStraight.has(step)) hard.add(step)
    })
  }

  const noise = Math.max(...marks.map((mark) => mark.noise))
  const hardStops = [...hard].sort((one, other) => one - other)
  if (hardStops.length === 0) return null

  // The last place before and the first one after, at some distance.
  const estimateWay = (master: number, place: number): Point | null => {
    const { places, steps } = trails[master]!
    const at = places[wrap(place, count)]!
    const least = marks[master]!.noise > 0 ? 9 : 6
    const walk = (way: 1 | -1) => {
      let next = place
      for (;;) {
        const step = way > 0 ? next : next - 1
        if (!closed && (step < 0 || step >= stepCount)) break
        next += way
        if (hard.has(wrap(next, count)) || Math.abs(next - place) >= count)
          break
        if (distance(places[wrap(next, count)]!, at) >= least) break
      }
      return places[wrap(next, count)]!
    }
    const [before, after] = [
      steps[wrap(place - 1, stepCount)]!,
      steps[wrap(place, stepCount)]!,
    ]
    if (!before.isLine && !after.isLine) {
      const [into, out] = [wayInto(before), wayOut(after)]
      if (into && out && Math.min(into.reach, out.reach) >= OWN_WAY_REACH) {
        const reach = into.reach + out.reach
        return directionOf(
          { x: 0, y: 0 },
          {
            x:
              (into.direction.x * into.reach + out.direction.x * out.reach) /
              reach,
            y:
              (into.direction.y * into.reach + out.direction.y * out.reach) /
              reach,
          }
        )
      }
    }
    return middleWay(walk(-1), at, walk(1))
  }

  // The points of another master are seldom at their extremes as exactly.
  const readLevel = (place: number, guess: Point | null) => {
    const axis = levels[0]!.get(place)
    const off = guess && (axis === 'x' ? guess.y : guess.x)
    return axis && off !== null && Math.abs(off) < NEARLY_LEVEL ? axis : null
  }

  const straightAt = new Map<number, { before?: Section; after?: Section }>()
  const straightSections = straights.map(
    ({ from, to }): Section => ({ from, to, isStraight: true, isHeld: false })
  )
  for (const section of straightSections) {
    const start = wrap(section.from, count)
    const end = wrap(section.to, count)
    straightAt.set(start, { ...straightAt.get(start), after: section })
    straightAt.set(end, { ...straightAt.get(end), before: section })
  }
  const waysCache = new Map<string, Ways>()
  const waysAt = (master: number, placeAt: number): Ways => {
    const place = wrap(placeAt, count)
    const key = `${master},${place}`
    const known = waysCache.get(key)
    if (known) return known
    const { places, steps } = trails[master]!
    const own = (isInto: boolean) => {
      const at = isInto ? place - 1 : place
      if (!closed && (at < 0 || at >= stepCount)) return null
      const step = steps[wrap(at, stepCount)]!
      const way = isInto ? wayInto(step) : wayOut(step)
      return !step.isLine && way && way.reach >= OWN_WAY_REACH
        ? way.direction
        : null
    }
    let ways: Ways
    if (corners.includes(place)) {
      ways = { into: own(true), out: own(false) }
    } else {
      const { before, after } = straightAt.get(place) ?? {}
      const straight = before ?? after
      const guess = estimateWay(master, place)
      const level = levels[master]!.get(place) ?? readLevel(place, guess)
      if (straight) {
        const way = directionOf(
          places[wrap(straight.from, count)]!,
          places[wrap(straight.to, count)]!
        )
        ways = { into: way, out: way }
      } else if (level && guess) {
        const way =
          level === 'x'
            ? { x: Math.sign(guess.x) || 1, y: 0 }
            : { x: 0, y: Math.sign(guess.y) || 1 }
        ways = { into: way, out: way }
      } else {
        const [into, out] = [own(true), own(false)]
        ways = into && out ? { into, out } : { into: guess, out: guess }
      }
    }
    waysCache.set(key, ways)
    return ways
  }

  const fits = new Map<string, Fit | null>()
  const fitBetween = (from: number, to: number, handleCount: number) => {
    const key = `${from},${to},${handleCount}`
    const known = fits.get(key)
    if (known !== undefined) return known
    let fit: Fit | null = { handles: [], errors: [] }
    for (let master = 0; master < trails.length; master += 1) {
      const all = pointsBetween(master, from, to)
      const { out } = waysAt(master, from)
      const into = waysAt(master, to).into
      const points = thin(all)
      const found = fitPoints(kind, handleCount, {
        points,
        out,
        into: into && { x: -into.x, y: -into.y },
      })
      if (!found) {
        fit = null
        break
      }
      fit!.handles.push(found.handles)
      fit!.errors.push(
        points === all
          ? found.error
          : Math.max(found.error, measureFit(kind, found.handles, all))
      )
    }
    fits.set(key, fit)
    return fit
  }

  const rooms = new Map<string, number[]>()
  const roomsBetween = (from: number, to: number) => {
    const key = `${from},${to}`
    let found = rooms.get(key)
    if (!found) {
      found = trails.map((_, master) =>
        readRoom ? readRoom(master, pointsBetween(master, from, to)) : Infinity
      )
      rooms.set(key, found)
    }
    return found
  }

  const describe = ({ from, to }: { from: number; to: number }) => {
    let nodes = 0
    let isAllLines = true
    for (let at = from; at < to; at += 1) {
      const { curve, isLine } = trail.steps[wrap(at, stepCount)]!
      nodes += curve.length - 2
      if (!isLine) isAllLines = false
      if (at > from && trail.knots[wrap(at, count)] !== null) nodes += 1
    }
    return { nodes, isAllLines }
  }

  const pickCandidates = (from: number, to: number, most: number) => {
    const inside = Array.from({ length: to - from - 1 }, (_, i) => from + 1 + i)
    if (inside.length <= most) return [from, ...inside, to]
    const { places } = trail
    let total = 0
    const at = inside.map((place) => {
      total += distance(
        places[wrap(place - 1, count)]!,
        places[wrap(place, count)]!
      )
      return total
    })
    total += distance(places[wrap(to - 1, count)]!, places[wrap(to, count)]!)
    const chosen = new Set<number>()
    for (let index = 1; index <= most; index += 1) {
      const wanted = (total * index) / (most + 1)
      let best = 0
      at.forEach((value, i) => {
        if (Math.abs(value - wanted) < Math.abs(at[best]! - wanted)) best = i
      })
      chosen.add(inside[best]!)
    }
    return [from, ...[...chosen].sort((one, other) => one - other), to]
  }

  const handleCounts =
    kind === 'cubic'
      ? [2]
      : Array.from({ length: MAX_QUADRATICS }, (_, index) => index + 1)

  const toPiece = ({ handles, errors }: Fit) => ({
    handles,
    error: Math.max(...errors),
  })

  // The fewest curves that stay within the limits.
  const solveCurves = (
    from: number,
    to: number,
    limitsOf: (newNodes: number) => number[],
    most: number
  ): { pieces: Piece[]; nodes: number } | null => {
    const isWithin = (fit: Fit | null, limits: number[]): fit is Fit =>
      fit !== null && fit.errors.every((error, m) => error <= limits[m]!)
    for (const handleCount of handleCounts) {
      if (handleCount >= most) return null
      const fit = fitBetween(from, to, handleCount)
      if (isWithin(fit, limitsOf(handleCount))) {
        return {
          pieces: [{ from, to, ...toPiece(fit) }],
          nodes: handleCount,
        }
      }
    }
    if (to - from < 3 || handleCounts[0]! * 2 + 1 >= most) return null
    let best: { pieces: Piece[]; nodes: number } | null = null
    for (const size of [FEW_CANDIDATES, MANY_CANDIDATES]) {
      const places = pickCandidates(from, to, size)
      const costs = places.map((_, index) => (index === 0 ? 0 : Infinity))
      const ways: Array<{ before: number; fit: Fit } | null> = places.map(
        () => null
      )
      const limits = limitsOf(handleCounts[0]! * 2 + 1)
      for (let start = 0; start < places.length - 1; start += 1) {
        if (costs[start] === Infinity) continue
        let misses = 0
        for (let end = start + 1; end < places.length; end += 1) {
          if (misses > 1) break
          let isFound = false
          for (const handleCount of handleCounts) {
            const fit = fitBetween(places[start]!, places[end]!, handleCount)
            if (!isWithin(fit, limits)) continue
            isFound = true
            const strain = Math.max(
              ...fit.errors.map((error, m) => error / (limits[m]! || 1))
            )
            const cost = costs[start]! + handleCount + 1 + strain ** 2 * 0.2
            if (cost < costs[end]!) {
              costs[end] = cost
              ways[end] = { before: start, fit }
            }
            break
          }
          misses = isFound ? 0 : misses + 1
        }
      }
      if (costs.at(-1) !== Infinity) {
        const pieces: Piece[] = []
        for (let end = places.length - 1; end > 0; ) {
          const { before, fit } = ways[end]!
          pieces.unshift({
            from: places[before]!,
            to: places[end]!,
            ...toPiece(fit),
          })
          end = before
        }
        const nodes = pieces.reduce(
          (sum, { handles }) => sum + handles[0]!.length + 1,
          -1
        )
        if (nodes < (best?.nodes ?? most)) best = { pieces, nodes }
        if (pieces.length <= 2) break
      }
      if (places.length === to - from + 1) break
    }
    return best
  }

  interface Result {
    // Null leaves the outline as it is.
    pieces: Piece[] | null
    nodes: number
  }

  const solveLine = (from: number, to: number, limits: number[]) => {
    let error = 0
    const isFit = trails.every((_, master) => {
      const points = pointsBetween(master, from, to)
      const most = lineError(points)
      if (most > limits[master]!) return false
      error = Math.max(error, most)
      const way = directionOf(points[0]!, points.at(-1)!)
      const isFlat = (place: number, side: keyof Ways) =>
        corners.includes(wrap(place, count)) ||
        turnBetween(way, waysAt(master, place)[side]) <= MAX_KINK
      return isFlat(from, 'into') && isFlat(to, 'out')
    })
    return isFit ? [{ from, to, handles: trails.map(() => []), error }] : null
  }

  const solveSection = (
    section: Section,
    tolerance: number,
    share = 1
  ): Result => {
    const { from, to } = section
    const { nodes, isAllLines } = describe(section)
    const kept = { pieces: null, nodes }
    if (section.isHeld || nodes === 0) return kept
    const room = roomsBetween(from, to)
    const limit = (most: number) =>
      room.map((free) =>
        // The dots of a picture lie that far beside any outline.
        Math.min(free > TOUCHING_ROOM ? Math.max(free, noise) : free, most)
      )
    const line = solveLine(
      from,
      to,
      limit(
        isAllLines
          ? Math.max(
              Math.min(MAX_LINE_ERROR, tolerance * LINE_SHARE),
              Math.min(1, tolerance) *
                (section.isStraight
                  ? noise * STRAIGHT_DOTS + ROUNDED
                  : noise * DOTS)
            )
          : Math.min(CURVE_AS_LINE, tolerance)
      )
    )
    if (line) return { pieces: line, nodes: 0 }
    if (section.isStraight && noise === 0) return kept
    const curves = solveCurves(
      from,
      to,
      (newNodes) => {
        // The less there is to gain, the closer it has to be.
        const gain = (nodes + 1) / (newNodes + 1)
        const worth = Math.min(
          MOST_WORTH,
          0.08 + (gain - 1) * 0.28 + (gain - 1) ** 2 * 0.05
        )
        return limit(
          tolerance * share * (isAllLines ? Math.max(1, worth) : worth)
        )
      },
      isAllLines && to - from > 2 ? nodes + 1 : nodes
    )
    return curves ?? kept
  }

  const listSections = (from: number, to: number): Section[] => {
    const sections: Section[] = []
    let at = from
    while (at < to) {
      const straight = straightAt.get(wrap(at, count))?.after
      if (straight && at + straight.to - straight.from <= to) {
        const end = at + straight.to - straight.from
        sections.push({ from: at, to: end, isStraight: true, isHeld: false })
        at = end
        continue
      }
      let end = at + 1
      while (end < to && !soft.has(wrap(end, count))) end += 1
      sections.push({
        from: at,
        to: end,
        isStraight: false,
        isHeld: held.has(wrap(at, stepCount)),
      })
      at = end
    }
    return sections
  }

  // In a picture a gentle curve looks like a row of lines.
  const isSureLine = ({ from, to, isStraight }: Section) => {
    if (!isStraight) return false
    const [start, end] = [from, to].map((at) => trail.places[wrap(at, count)]!)
    const [across, along] = [
      Math.abs(end!.x - start!.x),
      Math.abs(end!.y - start!.y),
    ].sort((one, other) => one - other) as [number, number]
    return noise === 0 || (across <= noise * 1.5 && along >= LEAST_SURE_LINE)
  }

  const stretches = hardStops.flatMap((stop, index) => {
    const next = hardStops[index + 1]
    if (next !== undefined) return [{ from: stop, to: next }]
    return closed ? [{ from: stop, to: hardStops[0]! + count }] : []
  })

  return (tolerance) => {
    const pieces: Array<Piece | Section> = []
    let isChanged = false
    for (const { from, to } of stretches) {
      const sections = listSections(from, to)
      const results = sections.map((one) => solveSection(one, tolerance))
      const nodes = results.reduce(
        (sum, result) => sum + result.nodes,
        sections.length - 1
      )
      if (sections.length > 1 && !sections.some((one) => one.isHeld)) {
        const whole = solveSection(
          { from, to, isStraight: false, isHeld: false },
          tolerance,
          sections.some(isSureLine) ? OVER_LINE_SHARE : 1
        )
        if (whole.pieces && whole.nodes < nodes) {
          pieces.push(...whole.pieces)
          isChanged = true
          continue
        }
      }
      results.forEach((result, index) => {
        if (result.pieces) isChanged = true
        pieces.push(...(result.pieces ?? [sections[index]!]))
      })
    }
    if (!isChanged) return null
    // Best begun where a point is, not halfway between two handles.
    const start = Math.max(
      0,
      closed
        ? pieces.findIndex(
            ({ from }) => trail.knots[wrap(from, count)] !== null
          )
        : 0
    )
    const ordered = [...pieces.slice(start), ...pieces.slice(0, start)]
    const results = contours.map((_, master) => build(master, ordered))
    if (
      results[0]!.knots.length < (closed ? 2 : 1) ||
      countNodes(results[0]!) >= countNodes(originals[0]!)
    ) {
      return null
    }
    const error = Math.max(
      ...pieces.map((piece) => ('error' in piece ? piece.error : 0))
    )
    return { contours: results, error }
  }

  function build(master: number, pieces: Array<Piece | Section>): Contour {
    const { path, knots, segments } = contours[master]!
    const { places } = trails[master]!
    const newIds = new Map<number, OnCurvePathNode>()
    const isNew = (piece: Piece | Section | undefined): piece is Piece =>
      piece !== undefined && 'handles' in piece
    const knotAt = (place: number, isSmooth: boolean): OnCurvePathNode => {
      const at = wrap(place, count)
      const index = trail.knots[at]
      const own =
        index === null || index === undefined ? undefined : knots[index]
      const known = own ?? newIds.get(at)
      const { x, y } = places[at]!
      const knot = known ?? {
        id: generateId('node'),
        kind: 'oncurve' as const,
        x,
        y,
        segmentType: kind,
        smooth: true,
      }
      if (!known) newIds.set(at, knot)
      const whole =
        levelled || !own
          ? { ...knot, x: Math.round(x), y: Math.round(y) }
          : knot
      return isSmooth && !knot.smooth ? { ...whole, smooth: true } : whole
    }
    const items: Array<{
      place: number
      knot: OnCurvePathNode
      segment: Segment
    }> = []
    pieces.forEach((piece, index) => {
      const before = pieces[index - 1] ?? (closed ? pieces.at(-1) : undefined)
      const isCorner = corners.includes(wrap(piece.from, count))
      if (isNew(piece)) {
        const handles = piece.handles[master]!
        const hasCurve =
          handles.length > 0 ||
          (isNew(before) && before.handles[master]!.length > 0)
        items.push({
          place: wrap(piece.from, count),
          knot: knotAt(piece.from, !isCorner && hasCurve),
          segment: {
            kind: handles.length > 0 ? kind : 'line',
            handles: handles.map(({ x, y }) =>
              makeHandle({ x: Math.round(x), y: Math.round(y) })
            ),
            isChanged: true,
          },
        })
        return
      }
      for (let at = piece.from; at < piece.to; at += 1) {
        const place = wrap(at, count)
        const { segment } = trail.steps[wrap(at, stepCount)]!
        const { kind: ownKind, handles } = segments[segment]!
        const firstStep = trail.steps.findIndex(
          (step) => step.segment === segment
        )
        const own: PathNode[] =
          ownKind === 'quadratic'
            ? [handles[wrap(at, stepCount) - firstStep]!]
            : handles
        const isImplied =
          trail.knots[place] === null &&
          (at > piece.from || (before !== undefined && !isNew(before)))
        const last = items.at(-1)
        if (isImplied && last) {
          last.segment = {
            ...last.segment,
            handles: [...last.segment.handles, ...own],
          }
          continue
        }
        items.push({
          place,
          knot: knotAt(
            at,
            at === piece.from &&
              isNew(before) &&
              !isCorner &&
              ownKind !== 'line'
          ),
          segment: {
            kind: ownKind,
            handles: own,
            isChanged: segments[segment]!.isChanged,
          },
        })
      }
    })
    // The first item may go on from the last one, halfway between handles.
    const start = items.reduce(
      (best, { place }, index) => (place < items[best]!.place ? index : best),
      0
    )
    const ordered = [...items.slice(start), ...items.slice(0, start)]
    return {
      path,
      knots: [
        ...ordered.map(({ knot }) => knot),
        ...(closed ? [] : [contours[master]!.knots.at(-1)!]),
      ],
      segments: ordered.map(({ segment }) => segment),
    }
  }
}
