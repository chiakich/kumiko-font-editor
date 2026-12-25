// Finds a part that two characters have in common, and lays the one drawing
// over the other there.

import type { PathData } from '@/domain'
import { scorePartFit, type Rect } from '@/lib/components/componentAssembly'
import { measurePiece } from '@/lib/components/outlinePieces'
import {
  cutPartFromCharacter,
  findReplaceablePart,
  type PartFrame,
} from '@/lib/components/partReplacement'
import { flattenContour } from '@/lib/qualityCheck/polygonGeometry'
import { findPartSlots, type PartSlot } from '@/lib/components/radicalForms'
import {
  buildDeepPlacements,
  type GlyphwikiPartPlacement,
} from '@/lib/glyph/glyphwikiComposition'

// Of the part. More means that a stroke of a neighbour was taken along, that
// one is missing, or that the part is drawn in another way.
const MAX_DIFFERENCE = 0.15
const MAX_DIFFERENCE_WITHOUT_ONE = 0.06
const OUTLINE_POINTS = 32
const MIN_ASPECT = 0.4
const MIN_SHARED_OUTLINES = 2

// Null when the character is the part itself.
type PartPlace = PartSlot | null

export interface SharedPart {
  character: string
  own: PartPlace
  other: PartPlace
}

interface Drawing {
  paths: PathData[]
  frame: PartFrame
}

export const findSharedPart = (
  compositionMap: Map<string, GlyphwikiPartPlacement[]>,
  toCanonical: (character: string) => string,
  own: string,
  other: string,
  preferred: string | null
): SharedPart | null => {
  const placesOf = (character: string, part: string): PartPlace[] =>
    toCanonical(character) === part
      ? [null]
      : findPartSlots(compositionMap, character, (candidate) =>
          toCanonical(candidate) === part ? part : null
        )
  const candidates = [
    ...(preferred ? [preferred] : []),
    ...(buildDeepPlacements(compositionMap, own) ?? []).map(({ char }) => char),
    own,
  ]
  for (const character of new Set(candidates.map(toCanonical))) {
    const pairs = placesOf(own, character).flatMap((ownPlace) =>
      placesOf(other, character).map((otherPlace) => ({
        character,
        own: ownPlace,
        other: otherPlace,
        score:
          ownPlace && otherPlace
            ? scorePartFit(ownPlace.box, otherPlace.box)
            : 0,
      }))
    )
    if (pairs.length > 0) {
      return pairs.reduce((best, pair) =>
        pair.score < best.score ? pair : best
      )
    }
  }
  return null
}

// Each may have caught a stroke of a neighbour, or missed one.
const listCuts = ({ paths, frame }: Drawing, place: PartPlace) =>
  (place
    ? [
        cutPartFromCharacter(paths, place, frame),
        // The rest of the character may not be drawn yet.
        findReplaceablePart(paths, place, frame),
      ]
    : [paths]
  ).flatMap((part) => (part?.length ? [readCut(part)] : []))

interface Point {
  x: number
  y: number
}

const walkEvenly = (corners: Point[], count: number): Point[] => {
  const points: Point[] = []
  const lengths = corners.map((corner, index) => {
    const next = corners[(index + 1) % corners.length]!
    return Math.hypot(next.x - corner.x, next.y - corner.y)
  })
  const step = lengths.reduce((sum, length) => sum + length, 0) / count
  let ahead = 0
  corners.forEach((corner, index) => {
    const next = corners[(index + 1) % corners.length]!
    const length = lengths[index]!
    for (; ahead < length && points.length < count; ahead += step) {
      const share = ahead / length
      points.push({
        x: corner.x + (next.x - corner.x) * share,
        y: corner.y + (next.y - corner.y) * share,
      })
    }
    ahead -= length
  })
  return points
}

// Outlines as shares of the part, which may be wider in one character.
export const readCut = (paths: PathData[]) => {
  const bounds = measurePiece(paths)
  const width = Math.max(1, bounds.xMax - bounds.xMin)
  const height = Math.max(1, bounds.yMax - bounds.yMin)
  // The thickness of 一 is no height to measure by.
  const size = Math.max(width, height) * MIN_ASPECT
  return {
    paths,
    bounds,
    outlines: paths.map((path) =>
      walkEvenly(flattenContour(path.nodes), OUTLINE_POINTS).map(
        ({ x, y }) => ({
          x: (x - bounds.xMin - width / 2) / Math.max(width, size),
          y: (y - bounds.yMin - height / 2) / Math.max(height, size),
        })
      )
    ),
  }
}

const farthestFrom = (points: Point[], others: Point[]) =>
  Math.max(
    ...points.map((point) =>
      Math.min(
        ...others.map(({ x, y }) => Math.hypot(point.x - x, point.y - y))
      )
    )
  )

export type Cut = ReturnType<typeof readCut>

// The largest distance between outlines that stand for each other.
export const compareCuts = (left: Cut, right: Cut) => {
  if (left.outlines.length !== right.outlines.length) return Infinity
  const pairs = left.outlines
    .flatMap((points, from) =>
      right.outlines.map((others, to) => ({
        from,
        to,
        distance: Math.max(
          farthestFrom(points, others),
          farthestFrom(others, points)
        ),
      }))
    )
    .sort((a, b) => a.distance - b.distance)
  const matched = { from: new Set<number>(), to: new Set<number>() }
  let largest = 0
  for (const { from, to, distance } of pairs) {
    if (matched.from.has(from) || matched.to.has(to)) continue
    matched.from.add(from)
    matched.to.add(to)
    largest = distance
  }
  return largest
}

interface Pair {
  to: Cut
  from: Cut
  maxDifference: number
}

const listPairs = (to: Cut, from: Cut): Pair[] => {
  const surplus = to.paths.length - from.paths.length
  if (
    Math.abs(surplus) !== 1 ||
    Math.min(to.paths.length, from.paths.length) < MIN_SHARED_OUTLINES
  ) {
    return [{ to, from, maxDifference: MAX_DIFFERENCE }]
  }
  // The one too many may be of a neighbour. Which one is a guess, so the others
  // have to fit better.
  const { paths } = surplus > 0 ? to : from
  return paths.map((left) => {
    const rest = readCut(paths.filter((path) => path !== left))
    return {
      to: surplus > 0 ? rest : to,
      from: surplus > 0 ? from : rest,
      maxDifference: MAX_DIFFERENCE_WITHOUT_ONE,
    }
  })
}

const centerOf = ({ xMin, xMax, yMin, yMax }: Rect) => ({
  x: (xMin + xMax) / 2,
  y: (yMin + yMax) / 2,
})

// How far the other drawing moves. Null when either part cannot be told apart.
export const alignSharedPart = (
  own: Drawing,
  other: Drawing,
  part: SharedPart
) => {
  const [best] = listCuts(own, part.own)
    .flatMap((to) =>
      listCuts(other, part.other).flatMap((from) => listPairs(to, from))
    )
    .map((pair) => ({ ...pair, difference: compareCuts(pair.to, pair.from) }))
    .filter(({ difference, maxDifference }) => difference <= maxDifference)
    .sort((left, right) => left.difference - right.difference)
  if (!best) return null
  const to = centerOf(best.to.bounds)
  const from = centerOf(best.from.bounds)
  return { x: Math.round(to.x - from.x), y: Math.round(to.y - from.y) }
}
