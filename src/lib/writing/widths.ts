// How wide a stroke is at a few places along its line, and all that lies
// between them.

export interface StrokeWidth {
  // From 0 at the start of the line to 1 at its end, by length.
  at: number
  // Of the weight of the stroke.
  share: number
}

// Never wider or thinner between two places than at both of them.
const slopesOf = (widths: StrokeWidth[]) => {
  const steps = widths.slice(1).map(({ at, share }, index) => {
    const before = widths[index]!
    return (share - before.share) / (at - before.at || 1e-6)
  })
  return widths.map((_, index) => {
    const [into, out] = [steps[index - 1], steps[index]]
    if (into === undefined || out === undefined) return into ?? out ?? 0
    return into * out <= 0 ? 0 : (2 * into * out) / (into + out)
  })
}

export const readWidths = (widths: StrokeWidth[]) => {
  const slopes = slopesOf(widths)
  return (at: number) => {
    const next = widths.findIndex((width) => width.at > at)
    if (next === 0) return widths[0]!.share
    if (next < 0) return widths.at(-1)!.share
    const [from, to] = [widths[next - 1]!, widths[next]!]
    const size = to.at - from.at
    const t = (at - from.at) / size
    const s = 1 - t
    return (
      s * s * (1 + 2 * t) * from.share +
      s * s * t * size * slopes[next - 1]! +
      t * t * (3 - 2 * t) * to.share -
      t * t * s * size * slopes[next]!
    )
  }
}

const MAX_WIDTHS = 10
// Closer together than this they cannot be told apart.
const APART = 0.02

const roundWidth = ({ at, share }: StrokeWidth): StrokeWidth => ({
  at: Math.round(at * 1000) / 1000,
  share: Math.round(share * 100) / 100,
})

// As few places as say the same.
export const pickWidths = (all: StrokeWidth[], allowed: number) => {
  let widths = [all[0]!, all.at(-1)!].map(roundWidth)
  widths[0]!.at = 0
  widths[1]!.at = 1
  while (widths.length < MAX_WIDTHS) {
    const shareAt = readWidths(widths)
    let furthest: StrokeWidth | null = null
    let most = allowed
    for (const width of all) {
      const off = Math.abs(shareAt(width.at) - width.share)
      const isFree = widths.every(({ at }) => Math.abs(at - width.at) >= APART)
      if (off > most && isFree) {
        most = off
        furthest = width
      }
    }
    if (!furthest) break
    widths = [...widths, roundWidth(furthest)].sort(
      (one, other) => one.at - other.at
    )
  }
  // One added early can have become needless.
  for (let index = widths.length - 2; index > 0; index -= 1) {
    const fewer = widths.toSpliced(index, 1)
    const shareAt = readWidths(fewer)
    if (
      all.every(({ at, share }) => Math.abs(shareAt(at) - share) <= allowed)
    ) {
      widths = fewer
    }
  }
  return widths
}
