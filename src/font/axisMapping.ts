import type { FontAxis } from '@/domain'

export type AxisPair = readonly [from: number, to: number]

// Pairs in any order. Outside them the slope is 1, as in fontTools.
export const mapThroughPairs = (
  value: number,
  pairs: readonly AxisPair[] | undefined
): number => {
  let below: AxisPair | undefined
  let above: AxisPair | undefined
  for (const pair of pairs ?? []) {
    // Of two pairs for one value, the later counts.
    if (pair[0] <= value && !(below && below[0] > pair[0])) below = pair
    if (pair[0] >= value && !(above && above[0] < pair[0])) above = pair
  }
  if (below?.[0] === value) return below[1]
  if (below && above) {
    const part = (value - below[0]) / (above[0] - below[0])
    return below[1] + part * (above[1] - below[1])
  }
  const end = below ?? above
  return end ? value + (end[1] - end[0]) : value
}

export const toUserLocation = (
  location: Record<string, number>,
  axes: Pick<FontAxis, 'name' | 'mapping'>[]
): Record<string, number> => {
  const result = { ...location }
  for (const { name, mapping } of axes) {
    if (!mapping?.length || result[name] === undefined) continue
    const toUser = mapping.map(([user, design]): AxisPair => [design, user])
    result[name] = mapThroughPairs(result[name], toUser)
  }
  return result
}

// The ends come out in order also where the map runs backwards.
export const toDesignAxis = ({ mapping, ...axis }: FontAxis): FontAxis => {
  const toDesign = (value: number) => mapThroughPairs(value, mapping)
  const values = axis.values?.map(toDesign)
  const ends = values?.length
    ? values
    : [toDesign(axis.minValue), toDesign(axis.maxValue)]
  return {
    ...axis,
    ...(values && { values }),
    minValue: Math.min(...ends),
    defaultValue: toDesign(axis.defaultValue),
    maxValue: Math.max(...ends),
  }
}
