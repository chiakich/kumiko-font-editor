type Holder = Record<string | number, unknown>

const isHolder = (value: unknown): value is Holder =>
  typeof value === 'object' && value !== null

export const valuesMatch = (a: unknown, b: unknown): boolean => {
  if (typeof a === 'number') return typeof b === 'number'
  if (!isHolder(a) || !isHolder(b)) return a === b
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => valuesMatch(item, b[index]))
    )
  }
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && valuesMatch(a[key], b[key]))
  )
}

const mixEntry = (
  holders: Holder[],
  key: string | number,
  shares: number[]
): unknown => {
  const first = holders[0][key]
  if (typeof first === 'number') {
    // Only differences are added, so what is the same everywhere stays exact.
    let sum = first
    for (let index = 1; index < holders.length; index += 1) {
      const value = holders[index][key] as number
      if (value !== first) sum += shares[index] * (value - first)
    }
    return sum
  }
  if (!isHolder(first)) return first
  const inner = holders.map((holder) => holder[key] as Holder)
  return Array.isArray(first)
    ? first.map((_, index) => mixEntry(inner, index, shares))
    : Object.fromEntries(
        Object.keys(first).map((name) => [name, mixEntry(inner, name, shares)])
      )
}

// For values that match, with shares that add up to 1.
export const mixValues = <Value>(values: Value[], shares: number[]): Value =>
  mixEntry(
    values.map((value) => ({ value })),
    'value',
    shares
  ) as Value
