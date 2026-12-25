import type { PathData } from '@/domain'
import { scorePartFit, type Rect } from '@/lib/components/componentAssembly'
import type { StemWidths } from '@/lib/components/partScaling/stems'
import {
  type PartWeight,
  measurePartWeight,
} from '@/lib/components/partWeight/readWeight'
import { findPartSlots } from '@/lib/components/radicalForms'
import { type Cut, compareCuts, readCut } from '@/lib/components/sharedPart'
import type {
  GlyphwikiPartBox,
  GlyphwikiPartPlacement,
} from '@/lib/glyph/glyphwikiComposition'
import { averageWeights } from '@/lib/strokes/strokeDefaults'

type Composition = ReadonlyMap<string, GlyphwikiPartPlacement[]>

// How deep 厶 is in 魅: in 鬼, which is in 魅.
const MAX_DEPTH = 3
const MAX_COMPARED = 24
// Common parts are in thousands of characters.
const MAX_RANKED = 200

const indexes = new WeakMap<Composition, Map<string, string[]>>()

const readIndex = (
  composition: Composition,
  toForm: (part: string) => string
) => {
  const known = indexes.get(composition)
  if (known) return known
  const index = new Map<string, string[]>()
  for (const [character, parts] of composition) {
    for (const part of new Set(parts.map(({ char }) => toForm(char)))) {
      const list = index.get(part)
      if (list) list.push(character)
      else index.set(part, [character])
    }
  }
  indexes.set(composition, index)
  return index
}

const listParts = (
  composition: Composition,
  toForm: (part: string) => string,
  character: string
) => {
  const parts = new Map<string, GlyphwikiPartBox | null>([
    [toForm(character), null],
  ])
  const walk = (whole: string, depth: number) => {
    for (const { char } of composition.get(whole) ?? []) {
      const form = toForm(char)
      if (parts.has(form)) continue
      const [slot] = findPartSlots(
        composition,
        character,
        (part) => (toForm(part) === form ? form : null),
        MAX_DEPTH
      )
      if (slot) parts.set(form, slot.box)
      if (depth < MAX_DEPTH) walk(char, depth + 1)
    }
  }
  walk(character, 1)
  return parts
}

const listHolders = (index: Map<string, string[]>, part: string) => {
  const holders = new Set([part])
  let latest = [part]
  for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
    latest = latest
      .flatMap((inner) => index.get(inner) ?? [])
      .filter((character) => !holders.has(character))
    latest.forEach((character) => holders.add(character))
  }
  return holders
}

// Characters that may have the same part, those with a part that looks most
// like it first.
export const listLikelyHolders = (
  composition: Composition,
  toForm: (part: string) => string,
  character: string,
  // Where the part is in the character, on the canvas of GlyphWiki.
  place: GlyphwikiPartBox,
  isDrawn: (character: string) => boolean
): string[] => {
  const index = readIndex(composition, toForm)
  const whole = { x1: 0, y1: 0, x2: 200, y2: 200 }
  const lists = [...listParts(composition, toForm, character)]
    .map(([part, box]) => ({
      part,
      box: box ?? whole,
      score: scorePartFit(box ?? whole, place),
    }))
    .sort((left, right) => left.score - right.score)
    .map(({ part, box }) => {
      const holders = [...listHolders(index, part)].filter(
        (holder) => holder !== character && isDrawn(holder)
      )
      const step = Math.max(1, holders.length / MAX_RANKED)
      return holders
        .filter(
          (_, at) => Math.floor(at / step) !== Math.floor((at - 1) / step)
        )
        .map((holder) => {
          const slots = findPartSlots(
            composition,
            holder,
            (inner) => (toForm(inner) === part ? part : null),
            MAX_DEPTH
          )
          return {
            holder,
            score: Math.min(
              scorePartFit(whole, box),
              ...slots.map((slot) => scorePartFit(slot.box, box))
            ),
          }
        })
        .sort((left, right) => left.score - right.score)
        .map(({ holder }) => holder)
    })
  // The place is only roughly known, so each part gets its turn.
  const chosen = new Set<string>()
  const longest = Math.max(0, ...lists.map(({ length }) => length))
  for (let at = 0; at < longest && chosen.size < MAX_COMPARED; at += 1) {
    lists.forEach((list, rank) => {
      // The likeliest one gets more.
      const taken = rank === 0 ? [list[2 * at], list[2 * at + 1]] : [list[at]]
      for (const holder of taken) {
        if (holder && chosen.size < MAX_COMPARED) chosen.add(holder)
      }
    })
  }
  return [...chosen]
}

// The same part is drawn thinner where it is much smaller.
const MAX_RATIO = Math.log(1.35)
const MAX_DIFFERENCE = 0.15
const MAX_SHIFT = 0.15

const sizeOf = ({ xMin, xMax, yMin, yMax }: Rect) => ({
  x: Math.max(1, xMax - xMin),
  y: Math.max(1, yMax - yMin),
})

const centerOf = ({ xMin, xMax, yMin, yMax }: Rect) => ({
  x: (xMin + xMax) / 2,
  y: (yMin + yMax) / 2,
})

const compareSizes = (left: Rect, right: Rect) => {
  const [one, other] = [sizeOf(left), sizeOf(right)]
  return Math.max(
    Math.abs(Math.log(one.x / other.x)),
    Math.abs(Math.log(one.y / other.y))
  )
}

export interface SamePart {
  paths: PathData[]
  weight: PartWeight
  // How much its size differs, as a logarithm.
  distance: number
}

// The outlines of another character that look like the part. They are found by
// their shape alone, as the part may not be in its place yet.
export const findSamePart = (
  part: PathData[],
  character: PathData[]
): SamePart | null => {
  const wanted = readCut(part)
  const singles = part
    .map((path) => readCut([path]))
    .sort((left, right) => areaOf(right.bounds) - areaOf(left.bounds))
  const [first, ...rest] = singles
  if (!first) return null
  const others = character
    .filter(({ closed }) => closed)
    .map((path) => readCut([path]))
  const from = centerOf(first.bounds)
  const size = sizeOf(wanted.bounds)
  let best: { cut: Cut; difference: number } | null = null
  for (const start of others) {
    if (
      compareSizes(start.bounds, first.bounds) > MAX_RATIO ||
      compareCuts(start, first) > MAX_DIFFERENCE
    ) {
      continue
    }
    const to = centerOf(start.bounds)
    const scale = {
      x: sizeOf(start.bounds).x / sizeOf(first.bounds).x,
      y: sizeOf(start.bounds).y / sizeOf(first.bounds).y,
    }
    const found = [start]
    for (const one of rest) {
      const center = centerOf(one.bounds)
      const away = (other: Cut) => {
        const { x, y } = centerOf(other.bounds)
        return Math.hypot(
          (x - to.x) / scale.x - (center.x - from.x),
          (y - to.y) / scale.y - (center.y - from.y)
        )
      }
      const [nearest] = others
        .filter((other) => !found.includes(other))
        .sort((left, right) => away(left) - away(right))
      if (!nearest || away(nearest) > Math.max(size.x, size.y) * MAX_SHIFT) {
        break
      }
      found.push(nearest)
    }
    if (found.length !== part.length) continue
    const cut = readCut(found.flatMap(({ paths }) => paths))
    const difference = compareCuts(cut, wanted)
    if (difference <= (best?.difference ?? MAX_DIFFERENCE)) {
      best = { cut, difference }
    }
  }
  const weight = best && measurePartWeight(best.cut.paths)
  return best && weight?.has.x && weight.has.y
    ? {
        paths: best.cut.paths,
        weight,
        distance: compareSizes(best.cut.bounds, wanted.bounds),
      }
    : null
}

const areaOf = (bounds: Rect) => sizeOf(bounds).x * sizeOf(bounds).y

const MIN_SAME = 3
const NEAREST = 8

// How the font draws the part elsewhere, at about the same size.
export const averageSameParts = (found: SamePart[]): StemWidths | null => {
  const near = found
    .filter(({ distance }) => distance <= MAX_RATIO)
    .sort((left, right) => left.distance - right.distance)
    .slice(0, NEAREST)
  return near.length < MIN_SAME
    ? null
    : averageWeights(near.map(({ weight }) => weight))
}
