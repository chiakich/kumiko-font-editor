// The method is that of fontTools, varLib/models.py (MIT, see CREDITS.md).
import type { FontAxis } from '@/domain'

type AxisEnds = Pick<
  FontAxis,
  'name' | 'minValue' | 'defaultValue' | 'maxValue'
>

// One number from -1 to 1 for every axis, 0 at its default.
export type Place = readonly number[]

// A master counts fully at the peak and not at all from the ends on.
interface Tent {
  axis: number
  lower: number
  peak: number
  upper: number
}

export interface MasterShare {
  master: number
  share: number
}

export const normaliseOnAxis = (
  value: number,
  { name, minValue, defaultValue, maxValue }: AxisEnds
): number => {
  if (!(minValue <= defaultValue && defaultValue <= maxValue)) {
    throw new Error(
      `The axis ${name} needs its minimum, default and maximum in order, not ${minValue}, ${defaultValue}, ${maxValue}.`
    )
  }
  const offset = Math.min(Math.max(value, minValue), maxValue) - defaultValue
  if (offset === 0) return 0
  return (
    offset / (offset < 0 ? defaultValue - minValue : maxValue - defaultValue)
  )
}

const listUsedAxes = (place: Place) =>
  place.flatMap((value, axis) => (value === 0 ? [] : [axis]))

const compareLists = (a: number[], b: number[]) => {
  const at = a.findIndex((value, index) => value !== b[index])
  return at < 0 ? 0 : a[at] - b[at]
}

// Regions depend on the order, so it follows fontTools.
const orderMasters = (places: Place[]) => {
  const masters = places.map((place, master) => ({
    master,
    place,
    used: listUsedAxes(place),
  }))
  const singles = masters.filter(({ used }) => used.length === 1)
  const rankOf = ({ place, used }: (typeof masters)[number]) => [
    used.length,
    -used.filter((axis) =>
      singles.some((single) => single.place[axis] === place[axis])
    ).length,
    ...used,
    ...used.map((axis) => Math.sign(place[axis])),
    ...used.map((axis) => Math.abs(place[axis])),
  ]
  return masters
    .map((master) => ({ ...master, rank: rankOf(master) }))
    .sort((a, b) => compareLists(a.rank, b.rank))
}
type OrderedMaster = ReturnType<typeof orderMasters>[number]

const cutTents = (tents: Tent[], place: Place) => {
  const isInside = tents.every(({ axis, lower, peak, upper }) => {
    const other = place[axis]
    return other === peak || (lower < other && other < upper)
  })
  if (!isInside) return
  const distances = tents.map(({ axis, lower, peak, upper }) => {
    const other = place[axis]
    if (other === peak) return 0
    return (other - peak) / ((other < peak ? lower : upper) - peak)
  })
  const furthest = Math.max(...distances)
  tents.forEach((tent, index) => {
    if (distances[index] !== furthest) return
    const other = place[tent.axis]
    if (other < tent.peak) tent.lower = other
    else tent.upper = other
  })
}

const buildTents = (
  { place, used }: OrderedMaster,
  earlier: OrderedMaster[],
  places: Place[]
): Tent[] => {
  const tents = used.map((axis) => {
    const peak = place[axis]
    const onAxis = places.map((other) => other[axis])
    return peak > 0
      ? { axis, lower: 0, peak, upper: Math.max(...onAxis) }
      : { axis, lower: Math.min(...onAxis), peak, upper: 0 }
  })
  for (const other of earlier) {
    const hasSameAxes =
      other.used.length === used.length && compareLists(other.used, used) === 0
    if (hasSameAxes) cutTents(tents, other.place)
  }
  return tents
}

const heightAt = (tents: Tent[], place: Place) => {
  let height = 1
  for (const { axis, lower, peak, upper } of tents) {
    const value = place[axis]
    if (value === peak) continue
    if (value <= lower || value >= upper) return 0
    height *=
      value < peak
        ? (value - lower) / (peak - lower)
        : (upper - value) / (upper - peak)
  }
  return height
}

// How much each master counts at a place. Those that do not count are left out.
// Null when two masters are at one place or none is at the default.
export const createMasterShares = (
  places: Place[]
): ((place: Place) => MasterShare[]) | null => {
  const isDefaultThere = places.some((place) => place.every((v) => v === 0))
  const hasTwins = new Set(places.map(String)).size < places.length
  if (!isDefaultThere || hasTwins) return null

  const ordered = orderMasters(places)
  const regions = ordered.map((master, index) =>
    buildTents(master, ordered.slice(0, index), places)
  )
  const heightsAtMasters = ordered.map(({ place }, index) =>
    regions.slice(0, index).map((tents) => heightAt(tents, place))
  )
  return (place) => {
    const shares = regions.map((tents) => heightAt(tents, place))
    // Each master only adds what the ones before it leave open at its place.
    for (let index = shares.length - 1; index > 0; index -= 1) {
      if (shares[index] === 0) continue
      heightsAtMasters[index].forEach((height, before) => {
        shares[before] -= shares[index] * height
      })
    }
    return ordered.flatMap(({ master }, index) =>
      shares[index] === 0 ? [] : [{ master, share: shares[index] }]
    )
  }
}
