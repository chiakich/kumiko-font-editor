import { keyOfBox } from '@/lib/components/missingParts'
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
