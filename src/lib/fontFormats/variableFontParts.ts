import type { FontAxis, FontData } from '@/domain'
import {
  getDefaultLocation,
  locationsMatch,
  toUserValue,
} from '@/font/designspaceLocation'

type Location = Record<string, number>
type Designspace = Pick<FontData, 'axes' | 'sources' | 'exportInstances'>

export interface VariableFontPart<T extends Designspace> {
  // Only what is at this place, with the place as the default.
  fontData: T
  // The values of the discrete axes.
  place: Location
  contains: (location: Location) => boolean
  hasDefaultSource: boolean
  isVariable: boolean
}

const isDiscrete = (axis: FontAxis) => Boolean(axis.values?.length)

// A font file cannot hold a discrete axis, so each of its values gets a file.
export const listVariableFontParts = <T extends Designspace>(
  fontData: T
): VariableFontPart<T>[] => {
  const axes = fontData.axes?.axes ?? []
  const discreteAxes = axes.filter(isDiscrete)
  const defaults = getDefaultLocation(axes)
  const placeOf = (location: Location): Location =>
    Object.fromEntries(
      discreteAxes.map(({ name }) => [name, location[name] ?? defaults[name]!])
    )
  const sources = Object.values(fontData.sources ?? {})
  const places = [placeOf({})]
  const instances = (fontData.exportInstances ?? []).filter(
    (instance) => instance.export !== false
  )
  for (const { location } of [...sources, ...instances]) {
    const place = placeOf(location)
    if (!places.some((known) => locationsMatch(known, place, discreteAxes))) {
      places.push(place)
    }
  }

  return places.map((place) => {
    const contains = (location: Location) =>
      locationsMatch(placeOf(location), place, discreteAxes)
    const pick = <Item extends { location: Location }>(items: Item[]) =>
      items
        .filter(({ location }) => contains(location))
        .map((item) => ({ ...item, location: { ...item.location, ...place } }))
    const partAxes = axes.map((axis) => {
      if (!isDiscrete(axis)) return axis
      const value = toUserValue(axis, place[axis.name]!)
      return {
        ...axis,
        values: [value],
        // fontTools looks the value up and does not interpolate.
        ...(axis.mapping?.length && {
          mapping: [[value, place[axis.name]!] as [number, number]],
        }),
        minValue: value,
        defaultValue: value,
        maxValue: value,
      }
    })
    const partSources = pick(sources)
    const hasDefaultSource = partSources.some(({ location }) =>
      locationsMatch(location, {}, partAxes)
    )
    return {
      fontData: {
        ...fontData,
        axes: fontData.axes && { ...fontData.axes, axes: partAxes },
        sources: Object.fromEntries(
          partSources.map((source) => [source.id, source])
        ),
        exportInstances: pick(fontData.exportInstances ?? []),
      },
      place,
      contains,
      hasDefaultSource,
      isVariable:
        discreteAxes.length < axes.length &&
        partSources.length > 1 &&
        hasDefaultSource,
    }
  })
}
