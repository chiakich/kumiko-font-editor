import type { FontAxis } from '@/domain'
import {
  createMasterShares,
  normaliseOnAxis,
  type Place,
} from '@/font/interpolation/masterShares'
import { mixValues, valuesMatch } from '@/font/interpolation/mixValues'

type Location = Record<string, number>

export type InterpolationAxis = Pick<
  FontAxis,
  'name' | 'minValue' | 'defaultValue' | 'maxValue' | 'values'
>

export type InterpolationProblem =
  | {
      kind: 'no-source-at-place'
      message: string
      wanted: string
      used: string
    }
  | { kind: 'bad-master-set' | 'values-do-not-match'; message: string }

export interface InterpolatedValue<Value> {
  value: Value
  problems: InterpolationProblem[]
}

interface Master<Value> {
  place: Place
  value: Value
}

interface MasterGroup<Value> {
  spot: Place
  masters: Master<Value>[]
  interpolate?: (place: Place) => InterpolatedValue<Value>
}

interface MastersInput<Value> {
  axes: InterpolationAxis[]
  locations: Location[]
  // One for each location. Masters without a value are left out.
  values: Array<Value | null | undefined>
}

const BAD_MASTER_SET: InterpolationProblem = {
  kind: 'bad-master-set',
  message:
    'Nothing can be interpolated here, so the nearest master is used: either two masters are at the same place or none is at the default of the axes. Check the locations of the masters.',
}
const VALUES_DO_NOT_MATCH: InterpolationProblem = {
  kind: 'values-do-not-match',
  message:
    'The masters are not built alike, so the nearest one is used. Give them the same contours, points and components.',
}

// The first of several that are equally near.
const findNearest = <Item>(
  items: Item[],
  placeOf: (item: Item) => Place,
  target: Place
): Item => {
  const distanceTo = (item: Item) =>
    placeOf(item).reduce(
      (sum, value, axis) => sum + (value - target[axis]) ** 2,
      0
    )
  let nearest = items[0]
  let nearestDistance = distanceTo(nearest)
  for (const item of items.slice(1)) {
    const distance = distanceTo(item)
    if (distance < nearestDistance) {
      nearest = item
      nearestDistance = distance
    }
  }
  return nearest
}

const putInOrder = (axis: InterpolationAxis): InterpolationAxis => {
  const maxValue = Math.max(axis.minValue, axis.maxValue)
  const defaultValue = Math.min(
    Math.max(axis.defaultValue, axis.minValue),
    maxValue
  )
  return { ...axis, defaultValue, maxValue }
}

const pickListedValue = (
  { name, values = [], defaultValue }: InterpolationAxis,
  location: Location
) => {
  const wanted = location[name]
  return wanted === undefined
    ? defaultValue
    : findNearest(values, (value) => [value], [wanted])
}

const interpolateGroup = <Value>(masters: Master<Value>[]) => {
  const [first, ...others] = masters.map(({ value }) => value)
  const sharesAt = createMasterShares(masters.map(({ place }) => place))
  const problems = [
    ...(sharesAt ? [] : [BAD_MASTER_SET]),
    ...(others.every((value) => valuesMatch(first, value))
      ? []
      : [VALUES_DO_NOT_MATCH]),
  ]
  return (place: Place): InterpolatedValue<Value> => {
    if (!sharesAt || problems.length > 0) {
      const { value } = findNearest(masters, (master) => master.place, place)
      return { value, problems }
    }
    const shares = sharesAt(place)
    return {
      value: mixValues(
        shares.map(({ master }) => masters[master].value),
        shares.map(({ share }) => share)
      ),
      problems,
    }
  }
}

// Locations and axes are in design units. The answer can be asked for any
// number of places.
export const interpolateMasters = <Value>({
  axes,
  locations,
  values,
}: MastersInput<Value>): ((location: Location) => InterpolatedValue<Value>) => {
  // Axes with a list of values, such as italic, have nothing in between.
  const listedAxes = axes.filter((axis) => axis.values?.length)
  const rangeAxes = axes
    .filter((axis) => !axis.values?.length)
    .map(putInOrder)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const toSpot = (location: Location) =>
    listedAxes.map((axis) => pickListedValue(axis, location))
  const toPlace = (location: Location) =>
    rangeAxes.map((axis) =>
      normaliseOnAxis(location[axis.name] ?? axis.defaultValue, axis)
    )
  const describeSpot = (spot: Place) =>
    listedAxes.map(({ name }, index) => `${name} ${spot[index]}`).join(', ')

  const groups = new Map<string, MasterGroup<Value>>()
  values.forEach((value, index) => {
    if (value === null || value === undefined) return
    const spot = toSpot(locations[index])
    const key = String(spot)
    const group = groups.get(key) ?? { spot, masters: [] }
    group.masters.push({ place: toPlace(locations[index]), value })
    groups.set(key, group)
  })
  if (groups.size === 0) {
    throw new Error('There is no master to interpolate from.')
  }

  return (location) => {
    const wantedSpot = toSpot(location)
    const group = findNearest(
      [...groups.values()],
      ({ spot }) => spot,
      wantedSpot
    )
    group.interpolate ??= interpolateGroup(group.masters)
    const answer = group.interpolate(toPlace(location))
    if (String(group.spot) === String(wantedSpot)) return answer
    const wanted = describeSpot(wantedSpot)
    const used = describeSpot(group.spot)
    const problem: InterpolationProblem = {
      kind: 'no-source-at-place',
      message: `There is no master at ${wanted}, so those at ${used} are used. Add a master there.`,
      wanted,
      used,
    }
    return { ...answer, problems: [problem, ...answer.problems] }
  }
}
