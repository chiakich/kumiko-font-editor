import type { GlyphData } from '@/domain'
import {
  hasDrawableGlyphContent,
  isKnownBlankGlyph,
} from '@/lib/glyph/glyphBlankness'
import { SCRIPT_RANGES } from '@/lib/glyph/glyphCategories'
import { hasOpenComments } from '@/lib/glyph/glyphComments'
import { getGlyphCharacter } from '@/lib/glyph/glyphRelations'
import { needsReview } from '@/lib/glyph/glyphReview'
import type { GlyphwikiPartPlacement } from '@/lib/glyph/glyphwikiComposition'
import {
  isHanCodePoint,
  isPartFormCharacter,
} from '@/lib/qualityCheck/hanClassification'
import {
  createSeededRandom,
  grayArticlePresets,
} from '@/lib/qualityCheck/qualityProof'

type Kind = 'part' | 'density' | 'other'

// Around the glyph: the four that touch its sides come from either list.
const SLOTS: Kind[] = [
  'density',
  'part',
  'other',
  'part',
  'density',
  'other',
  'density',
  'part',
]
export const NEIGHBOUR_COUNT = SLOTS.length

const DENSITY_SAMPLE = 60
const DENSITY_KEPT = 24
const FEWEST_OF_SCRIPT = 3
// Nearly every character has one of these.
const SINGLE_STROKES = new Set('一丨丶丿乀乁乙亅')
const USUAL = new Set(
  `${grayArticlePresets.join('')}abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789`
)

export type Compositions = ReadonlyMap<string, GlyphwikiPartPlacement[]>
export type NeighbourPool = Record<Kind, string[]>

const characters = new WeakMap<GlyphData, string | null>()

export const getProofCharacter = (glyph: GlyphData) => {
  let character = characters.get(glyph)
  if (character === undefined) {
    character = getGlyphCharacter(glyph)
    characters.set(glyph, character)
  }
  return character
}

// Punctuation, symbols and glyphs without a character stand among Han.
const getScript = (character: string | null) => {
  const codePoint = character?.codePointAt(0)
  if (
    codePoint === undefined ||
    isHanCodePoint(codePoint) ||
    !/[\p{L}\p{N}]/u.test(character!)
  ) {
    return 'Han'
  }
  return (
    SCRIPT_RANGES.find(({ from, to }) => codePoint >= from && codePoint <= to)
      ?.label ?? 'Han'
  )
}

export const isHanCharacter = (character: string | null) =>
  character !== null && isHanCodePoint(character.codePointAt(0) ?? 0)

const isFinished = (glyph: GlyphData) =>
  hasDrawableGlyphContent(glyph) &&
  !isKnownBlankGlyph(glyph) &&
  !needsReview(glyph) &&
  !hasOpenComments(glyph)

const shuffle = <T>(items: T[], random: () => number) => {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1))
    ;[items[index], items[other]] = [items[other]!, items[index]!]
  }
  return items
}

const listParts = (character: string, compositions: Compositions | null) =>
  (compositions?.get(character) ?? [])
    .map(({ char }) => char)
    .filter((part) => !SINGLE_STROKES.has(part))

export const buildNeighbourPool = (
  glyph: GlyphData,
  glyphs: Record<string, GlyphData>,
  compositions: Compositions | null,
  measureDensities: (characters: string[]) => ReadonlyMap<string, number>
): NeighbourPool => {
  const character = getProofCharacter(glyph)
  const byScript = new Map<string, Array<[id: string, character: string]>>()
  for (const candidate of Object.values(glyphs)) {
    const own = getProofCharacter(candidate)
    if (
      own === null ||
      candidate.id === glyph.id ||
      !/[\p{L}\p{N}]/u.test(own) ||
      isPartFormCharacter(own) ||
      !isFinished(candidate)
    ) {
      continue
    }
    const script = getScript(own)
    const list = byScript.get(script)
    if (list) list.push([candidate.id, own])
    else byScript.set(script, [[candidate.id, own]])
  }
  const isEnough = (list: unknown[] | undefined) =>
    (list?.length ?? 0) >= FEWEST_OF_SCRIPT
  const wanted = byScript.get(getScript(character))
  const han = byScript.get('Han')
  const candidates = isEnough(wanted)
    ? wanted!
    : isEnough(han)
      ? han!
      : [...byScript.values()].flat()

  // The same neighbours each time that the glyph is opened.
  const seed = Array.from(glyph.id).reduce(
    (sum, char) => (sum * 31 + char.codePointAt(0)!) | 0,
    7
  )
  const random = createSeededRandom(seed)
  // What readers know shows best whether the new one stands out.
  const other = [
    ...shuffle(
      candidates.filter(([, own]) => USUAL.has(own)),
      random
    ),
    ...shuffle(
      candidates.filter(([, own]) => !USUAL.has(own)),
      random
    ),
  ]

  const parts = new Set(character ? listParts(character, compositions) : [])
  const part =
    character && parts.size > 0
      ? other.filter(
          ([, own]) =>
            parts.has(own) ||
            listParts(own, compositions).some(
              (shared) => shared === character || parts.has(shared)
            )
        )
      : []

  const sample = other.slice(0, DENSITY_SAMPLE)
  const densities = character
    ? measureDensities([character, ...sample.map(([, own]) => own)])
    : null
  const target = character ? densities?.get(character) : undefined
  const distanceOf = (own: string) =>
    Math.abs((densities?.get(own) ?? Infinity) - (target ?? 0))
  const density =
    target === undefined
      ? []
      : sample
          .toSorted(([, a], [, b]) => distanceOf(a) - distanceOf(b))
          .slice(0, DENSITY_KEPT)

  const toIds = (list: Array<[string, string]>) => list.map(([id]) => id)
  return { part: toIds(part), density: toIds(density), other: toIds(other) }
}

const findUnused = (
  pool: NeighbourPool,
  slot: number,
  unavailable: ReadonlySet<string>
) =>
  [...pool[SLOTS[slot]!], ...pool.other].find((id) => !unavailable.has(id)) ??
  null

export interface Neighbours {
  shown: string[]
  // Not shown again until all others have been.
  used: ReadonlySet<string>
}

export const pickNeighbours = (
  pool: NeighbourPool,
  previous: ReadonlySet<string> = new Set()
): Neighbours => {
  const used = new Set(previous)
  const shown: string[] = []
  for (let slot = 0; slot < NEIGHBOUR_COUNT; slot += 1) {
    let id = findUnused(pool, slot, used)
    if (id === null) {
      used.clear()
      shown.forEach((other) => used.add(other))
      id = findUnused(pool, slot, used)
    }
    if (id === null) break
    shown.push(id)
    used.add(id)
  }
  // A font that has only a few glyphs shows them more than once.
  return {
    shown: shown.length
      ? SLOTS.map((_, slot) => shown[slot % shown.length]!)
      : [],
    used,
  }
}

export const replaceNeighbour = (
  pool: NeighbourPool,
  { shown, used }: Neighbours,
  slot: number
): Neighbours => {
  const id =
    findUnused(pool, slot, new Set([...used, ...shown])) ??
    findUnused(pool, slot, new Set(shown))
  if (id === null) return { shown, used }
  const isStartingOver = used.has(id)
  return {
    shown: shown.map((other, index) => (index === slot ? id : other)),
    used: new Set([...(isStartingOver ? shown : used), id]),
  }
}

// After some were deleted or renamed, the others keep their places.
export const replaceMissing = <T extends Neighbours & { pool: NeighbourPool }>(
  current: T,
  glyphs: Record<string, unknown>
): T => {
  const exists = (id: string) => glyphs[id] !== undefined
  if (current.shown.every(exists)) return current
  const pool: NeighbourPool = {
    part: current.pool.part.filter(exists),
    density: current.pool.density.filter(exists),
    other: current.pool.other.filter(exists),
  }
  const kept = current.shown.filter(exists)
  if (kept.length === 0) {
    return { ...current, pool, ...pickNeighbours(pool, current.used) }
  }
  let next: Neighbours = current
  current.shown.forEach((id, slot) => {
    if (!exists(id)) next = replaceNeighbour(pool, next, slot)
  })
  return {
    ...current,
    pool,
    used: next.used,
    shown: next.shown.map((id, slot) =>
      exists(id) ? id : kept[slot % kept.length]!
    ),
  }
}

export const canChangeNeighbours = (
  pool: NeighbourPool | null,
  shown: string[]
) => (pool?.other.length ?? 0) > new Set(shown).size
