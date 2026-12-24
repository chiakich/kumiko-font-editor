import { keyOfBox } from '@/lib/components/missingParts'
import type { WholePart } from '@/lib/components/wholeCharacter'
import type { GlyphwikiPartBox } from '@/lib/glyph/glyphwikiComposition'

interface PlacedPart {
  form: string
  pathIds: string[]
}

const NONE: ReadonlyMap<string, PlacedPart> = new Map()

// A part put in may not fill its slot, so its outlines are remembered.
const placedParts = new Map<string, ReadonlyMap<string, PlacedPart>>()

const keyOf = (
  projectId: string | null,
  glyphId: string | null,
  layerId: string | null
) => [projectId, glyphId, layerId].join('/')

export const getPlacedParts = (...place: Parameters<typeof keyOf>) =>
  placedParts.get(keyOf(...place)) ?? NONE

export const rememberPlacedPart = (
  place: Parameters<typeof keyOf>,
  box: GlyphwikiPartBox,
  part: PlacedPart
) => {
  const parts = new Map(getPlacedParts(...place))
  parts.set(keyOfBox(box), part)
  placedParts.set(keyOf(...place), parts)
}

export const rememberPlacedWhole = (
  place: Parameters<typeof keyOf>,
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
  placedParts.set(keyOf(...place), parts)
}
