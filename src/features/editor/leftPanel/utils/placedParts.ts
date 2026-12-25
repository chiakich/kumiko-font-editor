import {
  readPlacedParts,
  writePlacedParts,
  type PlacedPart,
} from '@/features/common/unfinished/placedParts'
import { keyOfBox } from '@/lib/components/missingParts'
import type { WholePart } from '@/lib/components/wholeCharacter'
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

export const rememberPlacedWhole = (
  place: Place,
  wholeParts: ReadonlyArray<Pick<WholePart, 'places'>>,
  // Of each of these.
  pathIds: string[][]
) => {
  const parts = new Map<string, PlacedPart>()
  wholeParts.forEach(({ places }, index) =>
    places.forEach(({ form, box }) => {
      const key = keyOfBox(box)
      const known = parts.get(key)?.pathIds ?? []
      parts.set(key, { form, pathIds: [...known, ...pathIds[index]!] })
    })
  )
  writePlacedParts(place, parts)
}
