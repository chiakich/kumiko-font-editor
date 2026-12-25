import {
  readPlacedParts,
  writePlacedParts,
  type PlacedPart,
} from '@/features/common/unfinished/placedParts'
import { keyOfBox } from '@/lib/components/missingParts'
import type { GlyphwikiPartBox } from '@/lib/glyph/glyphwikiComposition'

const NONE: ReadonlyMap<string, PlacedPart> = new Map()

type Place = Parameters<typeof readPlacedParts>

// A part put in may not fill its slot, so its outlines are remembered.
export const getPlacedParts = (...place: Place) =>
  readPlacedParts(...place) ?? NONE

export const rememberPlacedPart = (
  place: Place,
  box: GlyphwikiPartBox,
  part: PlacedPart
) => {
  const parts = new Map(getPlacedParts(...place))
  parts.set(keyOfBox(box), part)
  writePlacedParts(place, parts)
}
