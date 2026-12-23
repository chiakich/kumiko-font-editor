import type { GlyphData, GlyphLayerData, PathData } from '@/domain'
import { getNodeSegmentType } from '@/domain/glyphGeometry'
import { directionOf, distance, pointAt } from '@/lib/curves/bezier'
import { readContour, writeContour, type Contour } from '@/lib/curves/contour'
import {
  hasCurveSelection,
  keepExisting,
  listFittingLayers,
  type CurveSelection,
} from '@/lib/curves/editGlyphCurves'
import {
  endKnotOf,
  findRoundings,
  listSegmentsOf,
  readOutline,
} from '@/lib/corners/findRoundings'
import {
  isBend,
  makeInkTest,
  readArcKind,
  readCornerKind,
  type CornerKind,
  type HasInk,
} from '@/lib/corners/ink'
import {
  collapseQuadratics,
  curveOf,
  expandQuadratics,
  lengthOf,
  nextSegment,
  previousSegment,
  RADIANS,
  rotate,
  signedTurn,
  type Outline,
  type Rounding,
} from '@/lib/corners/outline'
import { restoreCorners } from '@/lib/corners/restoreCorners'
import { roundCorners, turnAt } from '@/lib/corners/roundCorners'

// Flatter ones belong to the shape of a stroke, unless they are picked.
const SHARP_TURN = 30 * RADIANS
const PICKED_TURN = 12 * RADIANS
const LEAST_TURN = 8 * RADIANS
const MOST_TURN = 172 * RADIANS
const MOST_TIP = 0.08
// Of the radius.
const RIGHT_ANGLE_TIP = 0.45

export interface CornerRadii {
  outer: number
  inner: number
  bend: number
}

interface SharpCorner {
  knotId: string
  kind: CornerKind
  turn: number
}

interface RoundedCorner {
  rounding: Rounding
  kind: CornerKind
}

interface PathCorners {
  pathIndex: number
  contours: Contour[]
  impliedIds: Set<string>
  sharp: SharpCorner[]
  rounded: RoundedCorner[]
}

export interface GlyphCorners {
  isSelection: boolean
  layers: GlyphLayerData[]
  paths: PathCorners[]
  outer: number
  inner: number
  bend: number
}

export const readPathCorners = (
  outline: Outline,
  hasInk: HasInk | null,
  leastTurn: number
): SharpCorner[] => {
  const { contour, tangents } = outline
  return contour.knots.flatMap((knot, index) => {
    const here = tangents[index]
    const before = previousSegment(contour, index)
    const after = nextSegment(contour, index)
    if (!here || here.isSmooth || before === null || after === null) return []
    const turn = signedTurn(here.into, here.out)
    const isUsable =
      Math.abs(turn) >= leastTurn &&
      Math.abs(turn) <= MOST_TURN &&
      [before, after].every(
        (segment) =>
          contour.segments[segment]!.kind !== 'other' &&
          lengthOf(contour, segment) > 0
      )
    if (!isUsable) return []
    const room = Math.min(lengthOf(contour, before), lengthOf(contour, after))
    // An open path has no ink, so all its corners are alike.
    const kind =
      contour.path.closed && hasInk
        ? readCornerKind(hasInk, knot, here.into, here.out, room)
        : 'outer'
    return {
      knotId: knot.id,
      turn,
      kind:
        kind === 'inner' && hasInk && isBend(hasInk, knot, here.into, here.out)
          ? 'bend'
          : kind,
    }
  })
}

export const readRoundingKind = (
  { contour }: Outline,
  rounding: Rounding,
  hasInk: HasInk | null
): CornerKind => {
  if (!contour.path.closed || !hasInk) return 'outer'
  const segments = listSegmentsOf(contour, rounding)
  const curve = curveOf(contour, segments[Math.floor(segments.length / 2)]!)
  const direction = directionOf(pointAt(curve, 0.49), pointAt(curve, 0.51))
  if (!direction) return 'joint'
  const { turn } = rounding
  const middle = pointAt(curve, 0.5)
  const kind = readArcKind(hasInk, middle, direction, turn)
  return kind === 'inner' &&
    isBend(
      hasInk,
      middle,
      rotate(direction, -turn / 2),
      rotate(direction, turn / 2)
    )
    ? 'bend'
    : kind
}

const VISIBLE: CornerKind[] = ['outer', 'inner', 'bend']

const chooseKinds = (kinds: CornerKind[], isSelection: boolean) =>
  new Set<CornerKind>(
    // Picked on purpose if nothing else is.
    !isSelection || kinds.some((kind) => VISIBLE.includes(kind))
      ? VISIBLE
      : ['joint']
  )

export const listPickedKeys = (selection: CurveSelection | null) => {
  const { nodeIds = [], segment = null } = selection ?? {}
  return segment
    ? [
        ...nodeIds,
        `${segment.pathId}:${segment.startNodeId}`,
        `${segment.pathId}:${segment.endNodeId}`,
      ]
    : nodeIds
}

export const readGlyphCorners = (
  glyph: GlyphData,
  layer: GlyphLayerData,
  selection: CurveSelection | null,
  maxRadius: number,
  unitsPerEm = 1000
): GlyphCorners => {
  const present = selection && keepExisting(selection, layer.paths)
  const scope = present && hasCurveSelection(present) ? present : null
  const layers = [layer, ...listFittingLayers(glyph, layer)]
  const hasInk = makeInkTest(layer.paths)
  const picked = new Set(listPickedKeys(scope))
  const touched: Array<{ path: PathCorners; corner: RoundedCorner }> = []
  const paths = layer.paths.flatMap((path, pathIndex): PathCorners[] => {
    const isPicked = ({ id }: { id: string }) => picked.has(`${path.id}:${id}`)
    if (scope && !path.nodes.some(isPicked)) return []
    const read = layers.flatMap(
      ({ paths: all }) => readContour(all[pathIndex]!) ?? []
    )
    if (read.length < layers.length || !read[0]!.segments.length) return []
    const expanded = read.map(expandQuadratics)
    const contours = expanded.map(({ contour }) => contour)
    const [first] = contours
    const outline = readOutline(first!)
    const isWhole = (segment: number) => {
      const curve = [
        first!.knots[segment]!,
        first!.knots[(segment + 1) % first!.knots.length]!,
      ]
      return (
        first!.segments[segment]!.handles.some(isPicked) ||
        curve.every(isPicked)
      )
    }
    const isRoundingPicked = (rounding: Rounding) =>
      listSegmentsOf(first!, rounding).some(isWhole) ||
      [rounding.first, endKnotOf(first!, rounding)].every((knot) =>
        isPicked(first!.knots[knot]!)
      )
    const sharp = readPathCorners(
      outline,
      hasInk,
      scope ? PICKED_TURN : SHARP_TURN
    ).filter(({ knotId, turn }) => {
      const knot = first!.knots.findIndex(({ id }) => id === knotId)
      return (
        (!scope || isPicked({ id: knotId })) &&
        contours.every((contour) => {
          const other = turnAt(contour, knot)
          return other * turn > 0 && Math.abs(other) >= LEAST_TURN
        })
      )
    })
    const found: PathCorners = {
      pathIndex,
      contours,
      impliedIds: new Set(
        expanded.flatMap(({ impliedIds }) => [...impliedIds])
      ),
      sharp,
      rounded: [],
    }
    const roundings = findRoundings(outline, {
      maxRadius: scope ? Infinity : maxRadius,
      maxTip: scope
        ? Infinity
        : Math.max(unitsPerEm * MOST_TIP, maxRadius * RIGHT_ANGLE_TIP),
      isChosen: scope ? isWhole : undefined,
    }).map((rounding) => ({
      rounding,
      kind: readRoundingKind(outline, rounding, hasInk),
    }))
    for (const corner of roundings) {
      if (!scope || isRoundingPicked(corner.rounding)) {
        found.rounded.push(corner)
      } else if (
        [corner.rounding.first, endKnotOf(first!, corner.rounding)].some(
          (knot) => isPicked(first!.knots[knot]!)
        )
      ) {
        touched.push({ path: found, corner })
      }
    }
    return [found]
  })
  // A point alone stands for the arcs on both sides.
  if (
    paths.every(({ sharp, rounded }) => sharp.length + rounded.length === 0)
  ) {
    touched.forEach(({ path, corner }) => path.rounded.push(corner))
  }
  const all = paths.flatMap(({ sharp, rounded }) => [...sharp, ...rounded])
  const kinds = chooseKinds(
    all.map(({ kind }) => kind),
    scope !== null
  )
  const chosen = paths.map((path) => ({
    ...path,
    sharp: path.sharp.filter(({ kind }) => kinds.has(kind)),
    rounded: path.rounded.filter(({ kind }) => kinds.has(kind)),
  }))
  const corners = (test: (kind: CornerKind) => boolean) =>
    chosen.reduce(
      (sum, { sharp, rounded }) =>
        sum +
        sharp.filter(({ kind }) => test(kind)).length +
        rounded
          .filter(({ kind }) => test(kind))
          .reduce((count, { rounding }) => count + rounding.corners, 0),
      0
    )
  return {
    isSelection: scope !== null,
    layers,
    paths: chosen,
    outer: corners((kind) => kind === 'outer' || kind === 'joint'),
    inner: corners((kind) => kind === 'inner'),
    bend: corners((kind) => kind === 'bend'),
  }
}

export interface CornerEditOptions {
  // Null makes the corners sharp again.
  radiiOf: ((layer: GlyphLayerData) => CornerRadii) | null
  includes: { inner: boolean; bend: boolean }
  // For outlines of straight lines only, which do not tell.
  fallbackKind: 'cubic' | 'quadratic'
}

export interface GlyphCornerEdit {
  // By layer, only what changed; null if nothing did.
  paths: Record<string, PathData[]> | null
  // Corners that now have the wanted shape, or as much of it as fits.
  corners: number
  // Two and two meet in a half circle, narrower than asked for.
  joined: number
  tight: number
  // Corners that stay as they were, as there is no room.
  skipped: number
  otherLayers: number
  // Keys of the points that stand where the corners were.
  nodeIds: string[]
}

const isSameOutline = (one: PathData, other: PathData) =>
  one.nodes.length === other.nodes.length &&
  one.nodes.every((node, index) => {
    const twin = other.nodes[index]!
    return (
      node.kind === twin.kind &&
      distance(node, twin) === 0 &&
      getNodeSegmentType(node) === getNodeSegmentType(twin)
    )
  })

export const areSameOutlines = (one: PathData[], other: PathData[]) =>
  one === other ||
  (one.length === other.length &&
    one.every((path, index) => isSameOutline(path, other[index]!)))

const readCurveKind = (paths: PathData[]) => {
  const kinds = paths.flatMap(({ nodes }) => nodes.map(getNodeSegmentType))
  return kinds.includes('quadratic')
    ? 'quadratic'
    : kinds.includes('cubic')
      ? 'cubic'
      : null
}

const editPath = (
  { contours, impliedIds, sharp, rounded }: PathCorners,
  radii: CornerRadii[] | null,
  kind: 'cubic' | 'quadratic'
) => {
  let active = rounded
  for (;;) {
    const restored = restoreCorners(
      contours,
      active.map(({ rounding }) => rounding)
    )
    const pointsOf = active.flatMap((corner, index) =>
      (restored.corners[index] ?? []).map((knotId) => ({ knotId, corner }))
    )
    const skipped = rounded.filter(
      (corner) => !pointsOf.some((point) => point.corner === corner)
    ).length
    if (!radii) {
      return {
        contours: restored.contours,
        corners: pointsOf.length,
        joined: 0,
        tight: 0,
        skipped,
        points: pointsOf.map(({ knotId }) => knotId),
        impliedIds,
      }
    }
    const radiiOf = (cornerKind: CornerKind) =>
      radii.map((all) => all[cornerKind === 'joint' ? 'outer' : cornerKind])
    const targets = [
      ...sharp.map((corner) => ({
        knotId: corner.knotId,
        radii: radiiOf(corner.kind),
      })),
      ...pointsOf.map(({ knotId, corner }) => ({
        knotId,
        radii: radiiOf(corner.kind),
      })),
    ]
    const result = roundCorners(restored.contours, targets, kind)
    // Better round as before than sharp.
    const lost = new Set(
      pointsOf.flatMap(({ knotId, corner }) =>
        result.dropped.includes(knotId) ? corner : []
      )
    )
    if (lost.size > 0) {
      active = active.filter((corner) => !lost.has(corner))
      continue
    }
    return {
      contours: result.contours,
      corners: result.arcs.length,
      joined: result.joined,
      tight: result.tight,
      skipped: skipped + result.dropped.length,
      points: result.arcs.flat(),
      impliedIds,
    }
  }
}

export const editGlyphCorners = (
  corners: GlyphCorners,
  { radiiOf, includes, fallbackKind }: CornerEditOptions
): GlyphCornerEdit => {
  const { layers, paths } = corners
  const radii = radiiOf ? layers.map(radiiOf) : null
  // Picked inner corners are wanted, whatever the setting for the rest.
  const takesAll = !radii || corners.outer === 0
  const isWanted = ({ kind }: { kind: CornerKind }) =>
    takesAll || (kind !== 'inner' && kind !== 'bend') || includes[kind]
  const kind =
    readCurveKind(layers.flatMap((layer) => layer.paths)) ?? fallbackKind
  const edited = layers.map((layer) => layer.paths)
  const edit: GlyphCornerEdit = {
    paths: null,
    corners: 0,
    joined: 0,
    tight: 0,
    skipped: 0,
    otherLayers: layers.length - 1,
    nodeIds: [],
  }
  for (const path of paths) {
    const wanted = {
      ...path,
      sharp: radii ? path.sharp.filter(isWanted) : [],
      rounded: path.rounded.filter(isWanted),
    }
    if (wanted.sharp.length + wanted.rounded.length === 0) continue
    const result = editPath(wanted, radii, kind)
    edit.corners += result.corners
    edit.joined += result.joined
    edit.tight += result.tight
    edit.skipped += result.skipped
    if (result.corners === 0) continue
    const written = result.contours.map((contour) =>
      writeContour(collapseQuadratics(contour, result.impliedIds))
    )
    const isChanged = written.some(
      (next, master) => !isSameOutline(next, edited[master]![path.pathIndex]!)
    )
    if (!isChanged) continue
    edit.nodeIds.push(...result.points.map((id) => `${written[0]!.id}:${id}`))
    written.forEach((next, master) => {
      edited[master] = edited[master]!.with(path.pathIndex, next)
    })
    edit.paths = {}
  }
  if (edit.paths) {
    edit.paths = Object.fromEntries(
      layers.map(({ id }, master) => [id, edited[master]!])
    )
  }
  return edit
}
