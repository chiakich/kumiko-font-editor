export interface PlacedPart {
  form: string
  pathIds: string[]
}

type Place = [
  projectId: string | null,
  glyphId: string | null,
  layerId: string | null,
]

const placeKey = (place: Place) => place.join('/')

const placedParts = new Map<string, ReadonlyMap<string, PlacedPart>>()

export const readPlacedParts = (...place: Place) =>
  placedParts.get(placeKey(place))

export const writePlacedParts = (
  place: Place,
  parts: ReadonlyMap<string, PlacedPart>
) => {
  placedParts.set(placeKey(place), parts)
}
