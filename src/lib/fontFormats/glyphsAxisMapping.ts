import { piecewiseLinearMap } from '@/font/fontra-ported/var-model'
import { findCustomParameter } from '@/lib/fontFormats/glyphsAxes'
import type { FontAxis } from '@/domain'

type Raw = Record<string, unknown>
// From the value in the design to the value for the user.
type Place = [design: number, user: number]

export interface PlacedItem {
  raw: Raw
  location: Record<string, number>
}

interface MappingInput {
  document: Raw
  masters: PlacedItem[]
  instances: PlacedItem[]
}

const toPlace = (design: unknown, user: unknown): Place[] => {
  const place = [design, user].map((value) =>
    value === undefined || value === '' ? NaN : Number(value)
  )
  return place.every(Number.isFinite) ? [place as Place] : []
}

const readAxisLocation = ({ raw, location }: PlacedItem, name: string) => {
  const list = findCustomParameter(raw, 'Axis Location')?.value
  const entry = (Array.isArray(list) ? (list as Raw[]) : []).find(
    ({ Axis }) => Axis === name
  )
  return entry ? toPlace(location[name], entry.Location) : []
}

const sortPlaces = (places: Place[]): Place[] | null => {
  const byDesign = new Map<number, number>()
  for (const [design, user] of places) {
    if (!byDesign.has(design)) byDesign.set(design, user)
  }
  const sorted = [...byDesign].sort(([a], [b]) => a - b)
  const steps = sorted
    .slice(1)
    .map(([, user], index) => user - sorted[index][1])
  const isOneWay =
    steps.every((step) => step > 0) || steps.every((step) => step < 0)
  return sorted.length > 0 && isOneWay ? sorted : null
}

const readPlaces = (
  { name, tag }: FontAxis,
  { document, masters, instances }: MappingInput
): Place[] | null => {
  const listed = findCustomParameter(document, 'Axis Mappings')?.value as
    | Record<string, Raw>
    | undefined
  const ofTag = listed?.[tag]
  if (ofTag && typeof ofTag === 'object') {
    const places = Object.entries(ofTag).flatMap(([user, design]) =>
      toPlace(design, user)
    )
    const sorted = sortPlaces(places)
    if (sorted) return sorted
  }
  // Like Glyphs, only when every master says where it is.
  const ofMasters = masters.map((master) => readAxisLocation(master, name))
  if (ofMasters.some((places) => places.length === 0)) return null
  const ofInstances = instances.flatMap((item) => readAxisLocation(item, name))
  return (
    sortPlaces([...ofMasters.flat(), ...ofInstances]) ??
    sortPlaces(ofMasters.flat())
  )
}

// The axes as the user of the font sees them. Locations stay as in the file.
export const mapGlyphsAxes = (
  axes: FontAxis[],
  input: MappingInput
): FontAxis[] =>
  axes.map((axis) => {
    const places = readPlaces(axis, input)
    if (!places || places.every(([design, user]) => design === user)) {
      return axis
    }
    const toUser = (value: number) =>
      Math.round(piecewiseLinearMap(value, Object.fromEntries(places)) * 1e4) /
      1e4
    const { minValue, defaultValue, maxValue } = axis
    const ends = [toUser(minValue), toUser(maxValue)]
    // fontTools needs an entry for each end and for the default.
    const mapping = new Map(
      [...places, ...[minValue, defaultValue, maxValue].map((value) => [value])]
        .map(([design, user]) => [user ?? toUser(design), design] as const)
        .sort(([a], [b]) => a - b)
    )
    return {
      ...axis,
      minValue: Math.min(...ends),
      defaultValue: toUser(defaultValue),
      maxValue: Math.max(...ends),
      mapping: [...mapping],
    }
  })
