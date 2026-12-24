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
import { findPartSlots, type PartSlot } from '@/lib/components/radicalForms'
import {
  buildDeepPlacements,
  type GlyphwikiPartPlacement,
} from '@/lib/glyph/glyphwikiComposition'

// Share of the em that two cuts of one part may differ by when the numbers of
// outlines do, as strokes may be drawn apart or joined.
const MAX_SIZE_DIFFERENCE = 0.12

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
  ).flatMap((part) =>
    part?.length ? [{ count: part.length, bounds: measurePiece(part) }] : []
  )

const lengthOf = (rect: Rect, axis: 'x' | 'y') =>
  axis === 'x' ? rect.xMax - rect.xMin : rect.yMax - rect.yMin

// How far the other drawing moves. Null when either part cannot be told apart.
export const alignSharedPart = (
  own: Drawing,
  other: Drawing,
  part: SharedPart
) => {
  const { top, bottom } = own.frame.verticalBox
  const pairs = listCuts(own, part.own).flatMap((to) =>
    listCuts(other, part.other).map((from) => ({
      to: to.bounds,
      from: from.bounds,
      hasSameCount: to.count === from.count,
      difference: Math.max(
        ...(['x', 'y'] as const).map((axis) =>
          Math.abs(lengthOf(to.bounds, axis) - lengthOf(from.bounds, axis))
        )
      ),
    }))
  )
  const [best] = pairs
    .filter(
      ({ hasSameCount, difference }) =>
        hasSameCount || difference <= MAX_SIZE_DIFFERENCE * (top - bottom)
    )
    .sort((left, right) => left.difference - right.difference)
  return best
    ? {
        x: Math.round(
          (best.to.xMin + best.to.xMax - best.from.xMin - best.from.xMax) / 2
        ),
        y: Math.round(
          (best.to.yMin + best.to.yMax - best.from.yMin - best.from.yMax) / 2
        ),
      }
    : null
}
