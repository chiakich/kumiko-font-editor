// More than this is no longer compared line by line.
const MOST_PAIRS = 1_000_000

interface Range {
  fromA: number
  toA: number
  fromB: number
  toB: number
}

const listUnique = (lines: string[], from: number, to: number) => {
  const found = new Map<string, number>()
  for (let index = from; index < to; index += 1) {
    const line = lines[index]!
    found.set(line, found.has(line) ? -1 : index)
  }
  return found
}

// The most lines that are in the same order on both sides.
const longestRising = (pairs: Array<[number, number]>) => {
  const ends: number[] = []
  const before = new Int32Array(pairs.length).fill(-1)
  pairs.forEach(([, b], index) => {
    let low = 0
    let high = ends.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (pairs[ends[middle]!]![1] < b) low = middle + 1
      else high = middle
    }
    if (low > 0) before[index] = ends[low - 1]!
    ends[low] = index
  })
  const rising: Array<[number, number]> = []
  for (let at = ends.at(-1) ?? -1; at >= 0; at = before[at]!) {
    rising.push(pairs[at]!)
  }
  return rising.reverse()
}

const listAnchors = (a: string[], b: string[], range: Range) => {
  const inB = listUnique(b, range.fromB, range.toB)
  const pairs: Array<[number, number]> = []
  for (const [line, index] of listUnique(a, range.fromA, range.toA)) {
    const other = inB.get(line) ?? -1
    if (index >= 0 && other >= 0) pairs.push([index, other])
  }
  return longestRising(pairs.sort(([left], [right]) => left - right))
}

const compareAll = (
  a: string[],
  b: string[],
  { fromA, toA, fromB, toB }: Range,
  found: Int32Array
) => {
  const height = toA - fromA
  const width = toB - fromB + 1
  if (height * width > MOST_PAIRS) return
  const lengths = new Uint32Array((height + 1) * width)
  for (let i = height - 1; i >= 0; i -= 1) {
    for (let j = width - 2; j >= 0; j -= 1) {
      lengths[i * width + j] =
        a[fromA + i] === b[fromB + j]
          ? lengths[(i + 1) * width + j + 1]! + 1
          : Math.max(lengths[(i + 1) * width + j]!, lengths[i * width + j + 1]!)
    }
  }
  let i = 0
  let j = 0
  while (i < height && j < width - 1) {
    if (a[fromA + i] === b[fromB + j]) {
      found[fromA + i] = fromB + j
      i += 1
      j += 1
    } else if (lengths[(i + 1) * width + j]! >= lengths[i * width + j + 1]!) {
      i += 1
    } else {
      j += 1
    }
  }
}

// For each line of `a`, the line of `b` that it is, or -1.
export const alignLines = (a: string[], b: string[]) => {
  const found = new Int32Array(a.length).fill(-1)
  const ranges: Range[] = [{ fromA: 0, toA: a.length, fromB: 0, toB: b.length }]
  while (ranges.length > 0) {
    let { fromA, toA, fromB, toB } = ranges.pop()!
    while (fromA < toA && fromB < toB && a[fromA] === b[fromB]) {
      found[fromA] = fromB
      fromA += 1
      fromB += 1
    }
    while (fromA < toA && fromB < toB && a[toA - 1] === b[toB - 1]) {
      toA -= 1
      toB -= 1
      found[toA] = toB
    }
    if (fromA === toA || fromB === toB) continue
    const range = { fromA, toA, fromB, toB }
    const anchors = listAnchors(a, b, range)
    if (anchors.length === 0) {
      compareAll(a, b, range, found)
      continue
    }
    for (const [atA, atB] of anchors) {
      found[atA] = atB
      ranges.push({ fromA, toA: atA, fromB, toB: atB })
      fromA = atA + 1
      fromB = atB + 1
    }
    ranges.push({ fromA, toA, fromB, toB })
  }
  return found
}
