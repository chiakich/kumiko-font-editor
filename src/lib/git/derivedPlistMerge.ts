import { changeSkipped, SKIP_EXPORT_KEY } from '@/lib/fontFormats/skippedGlyphs'
import type { SyncConflictResolution } from '@/lib/github/sync/types'

type PlistDict = Record<string, unknown>

export interface DerivedMergeResult<T> {
  value: T
  // Keys both sides changed to different values. `value` holds theirs for them.
  conflicts: string[]
}

const GLYPH_ORDER_KEY = 'public.glyphOrder'
const POSTSCRIPT_NAMES_KEY = 'public.postscriptNames'
// Bookkeeping of glyphs, which has nothing to do with settings of the font.
const GLYPH_NAME_KEYS = new Set([
  GLYPH_ORDER_KEY,
  POSTSCRIPT_NAMES_KEY,
  SKIP_EXPORT_KEY,
])
const MIN_SERIES_PREFIX = 3

export const canonicalJson = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([left], [right]) =>
            left < right ? -1 : 1
          )
        )
      : item
  ) ?? 'undefined'

export const isSamePlistValue = (left: unknown, right: unknown) =>
  left === right || canonicalJson(left) === canonicalJson(right)

export const asPlistDict = (value: unknown): PlistDict =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as PlistDict)
    : {}

const asNames = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []

// Appending every new glyph at the end makes any two contributions touch the
// same line, which GitHub's text merge reports as a conflict. Landing next to
// the nearest name of the same series keeps unrelated additions apart.
const insertBySeries = (names: string[], name: string) => {
  let bestIndex = -1
  for (let index = 0; index < names.length; index += 1) {
    const candidate = names[index]!
    if (
      candidate < name &&
      candidate.slice(0, MIN_SERIES_PREFIX) ===
        name.slice(0, MIN_SERIES_PREFIX) &&
      (bestIndex < 0 || candidate > names[bestIndex]!)
    ) {
      bestIndex = index
    }
  }
  names.splice(bestIndex < 0 ? names.length : bestIndex + 1, 0, name)
}

// Replays what changed from base to ours on top of theirs, keeping the key
// order of theirs.
export const mergePlistDict = (
  base: PlistDict,
  ours: PlistDict,
  theirs: PlistDict
): DerivedMergeResult<PlistDict> => {
  // Nothing to slot into: keep our own order instead of sorting by series.
  if (Object.keys(theirs).length === 0 && Object.keys(base).length === 0) {
    return { value: ours, conflicts: [] }
  }
  const values = new Map(Object.entries(theirs))
  const keys = [...values.keys()]
  const conflicts: string[] = []

  for (const key of new Set([...Object.keys(base), ...Object.keys(ours)])) {
    if (
      isSamePlistValue(ours[key], base[key]) ||
      isSamePlistValue(ours[key], theirs[key])
    ) {
      continue
    }
    if (!isSamePlistValue(theirs[key], base[key])) {
      conflicts.push(key)
      continue
    }
    if (ours[key] === undefined) {
      values.delete(key)
      continue
    }
    if (!values.has(key)) {
      insertBySeries(keys, key)
    }
    values.set(key, ours[key])
  }

  return {
    value: Object.fromEntries(
      keys.filter((key) => values.has(key)).map((key) => [key, values.get(key)])
    ),
    conflicts,
  }
}

export const hasReordered = (base: string[], next: string[]) => {
  const nextSet = new Set(next)
  const baseSet = new Set(base)
  return !isSamePlistValue(
    base.filter((name) => nextSet.has(name)),
    next.filter((name) => baseSet.has(name))
  )
}

export const mergeGlyphOrder = (
  base: string[],
  ours: string[],
  theirs: string[]
): DerivedMergeResult<string[]> => {
  if (theirs.length === 0 && base.length === 0) {
    return { value: ours, conflicts: [] }
  }
  const baseSet = new Set(base)
  const isReordered = hasReordered(base, ours)
  if (isReordered && !hasReordered(base, theirs)) {
    return mergeGlyphOrder(base, theirs, ours)
  }
  const isContested =
    isReordered &&
    hasReordered(
      ours.filter((name) => baseSet.has(name)),
      theirs
    )

  const oursSet = new Set(ours)
  const merged = theirs.filter(
    (name) => !baseSet.has(name) || oursSet.has(name)
  )
  const present = new Set(merged)
  const lastKnownIndex = ours.findLastIndex((name) => baseSet.has(name))
  ours.forEach((name, index) => {
    if (baseSet.has(name) || present.has(name)) {
      return
    }
    const previousIndex =
      index < lastKnownIndex ? merged.indexOf(ours[index - 1] ?? '') : -1
    if (previousIndex >= 0) {
      merged.splice(previousIndex + 1, 0, name)
    } else {
      insertBySeries(merged, name)
    }
    present.add(name)
  })
  return { value: merged, conflicts: isContested ? [GLYPH_ORDER_KEY] : [] }
}

export const withoutGlyphNames = (lib: PlistDict): PlistDict =>
  Object.fromEntries(
    Object.entries(lib).filter(([key]) => !GLYPH_NAME_KEYS.has(key))
  )

// Whoever dropped these since then did not drop them.
export const withoutNames = (
  lib: PlistDict,
  names: ReadonlySet<string>
): PlistDict =>
  names.size === 0
    ? lib
    : Object.fromEntries(
        Object.entries(lib).map(([key, value]) => {
          if (key === GLYPH_ORDER_KEY || key === SKIP_EXPORT_KEY) {
            return [key, asNames(value).filter((name) => !names.has(name))]
          }
          return key === POSTSCRIPT_NAMES_KEY
            ? [
                key,
                Object.fromEntries(
                  Object.entries(asPlistDict(value)).filter(
                    ([name]) => !names.has(name)
                  )
                ),
              ]
            : [key, value]
        })
      )

// A base that lets the chosen side win where both named the glyph anew.
export const withProductionNamesOf = (
  base: PlistDict,
  ours: PlistDict,
  theirs: PlistDict,
  choices: ReadonlyMap<string, SyncConflictResolution>,
  // Here it also wins where only one side has a name.
  others: ReadonlySet<string>
): PlistDict => {
  if (choices.size === 0) return base
  const [baseNames, ourNames, theirNames] = [base, ours, theirs].map((lib) =>
    asPlistDict(lib[POSTSCRIPT_NAMES_KEY])
  ) as [PlistDict, PlistDict, PlistDict]
  const names = { ...baseNames }
  for (const [name, choice] of choices) {
    const [was, mine, other] = [baseNames, ourNames, theirNames].map(
      (item) => item[name]
    )
    if (!others.has(name) && (was === mine || was === other)) continue
    if (mine === other) continue
    names[name] = choice === 'keepLocal' ? other : mine
    if (names[name] === undefined) delete names[name]
  }
  return { ...base, [POSTSCRIPT_NAMES_KEY]: names }
}

const mergeSkipped = (base: string[], ours: string[], theirs: string[]) => {
  const [baseSet, oursSet] = [new Set(base), new Set(ours)]
  return changeSkipped(theirs, {
    added: new Set(ours.filter((name) => !baseSet.has(name))),
    removed: new Set(base.filter((name) => !oursSet.has(name))),
  })
}

// lib.plist mixes glyph bookkeeping, which merges as a set, with settings that
// need a decision when both sides changed them.
export const mergeUfoLib = (
  base: PlistDict,
  ours: PlistDict,
  theirs: PlistDict
): DerivedMergeResult<PlistDict> => {
  const order = mergeGlyphOrder(
    asNames(base[GLYPH_ORDER_KEY]),
    asNames(ours[GLYPH_ORDER_KEY]),
    asNames(theirs[GLYPH_ORDER_KEY])
  )
  const postscriptNames = mergePlistDict(
    asPlistDict(base[POSTSCRIPT_NAMES_KEY]),
    asPlistDict(ours[POSTSCRIPT_NAMES_KEY]),
    asPlistDict(theirs[POSTSCRIPT_NAMES_KEY])
  )
  const skipped = mergeSkipped(
    asNames(base[SKIP_EXPORT_KEY]),
    asNames(ours[SKIP_EXPORT_KEY]),
    asNames(theirs[SKIP_EXPORT_KEY])
  )
  const rest = mergePlistDict(
    withoutGlyphNames(base),
    withoutGlyphNames(ours),
    withoutGlyphNames(theirs)
  )

  // Seed from theirs so the derived keys keep their position in the file.
  const value: PlistDict = {}
  for (const key of Object.keys(theirs)) {
    if (key === GLYPH_ORDER_KEY) {
      value[key] = order.value
    } else if (key === POSTSCRIPT_NAMES_KEY) {
      value[key] = postscriptNames.value
    } else if (key === SKIP_EXPORT_KEY) {
      value[key] = skipped
    } else if (key in rest.value) {
      value[key] = rest.value[key]
    }
  }
  for (const [key, item] of Object.entries(rest.value)) {
    value[key] ??= item
  }
  if (order.value.length > 0) {
    value[GLYPH_ORDER_KEY] ??= order.value
  }
  if (Object.keys(postscriptNames.value).length > 0) {
    value[POSTSCRIPT_NAMES_KEY] ??= postscriptNames.value
  }
  if (skipped.length > 0) {
    value[SKIP_EXPORT_KEY] ??= skipped
  }

  return {
    value,
    conflicts: [
      ...order.conflicts,
      ...postscriptNames.conflicts,
      ...rest.conflicts,
    ],
  }
}
