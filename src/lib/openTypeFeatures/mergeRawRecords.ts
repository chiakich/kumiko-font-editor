import {
  addLanguageSystem,
  isSameLanguageSystem,
} from '@/lib/openTypeFeatures/languageSystems'
import type {
  FeatureRecord,
  GlyphClass,
  LanguageSystem,
  LookupRecord,
  MarkClass,
  OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures/types'

export interface RawRecords {
  languageSystems: LanguageSystem[]
  glyphClasses: GlyphClass[]
  markClasses: MarkClass[]
  lookups: LookupRecord[]
  features: FeatureRecord[]
}

const NOT_WORD = /[^@\w.-]+/

const nextFree = (base: string, used: Set<string>) => {
  let value = base
  for (let suffix = 2; used.has(value); suffix += 1) value = `${base}_${suffix}`
  used.add(value)
  return value
}

// The same rule may have been typed in here and imported there.
const describe = (record: object) =>
  JSON.stringify(record, (key, value: unknown) =>
    key === 'origin' ? undefined : value
  )

// A class written in a rule, such as [@UC a], is kept as it was typed.
const renameInside = <T>(value: T, newNames: ReadonlyMap<string, string>): T =>
  JSON.parse(JSON.stringify(value), (_key, item: unknown) =>
    typeof item === 'string' && item.startsWith('[')
      ? item.replace(/@[\w.-]+/g, (name) => newNames.get(name) ?? name)
      : item
  ) as T

const listNamed = (
  records: Pick<RawRecords, 'glyphClasses' | 'markClasses' | 'lookups'>
) => [...records.glyphClasses, ...records.markClasses, ...records.lookups]

// Ids come from names and positions in the text, so text added later can bring
// the same ones. Records that differ get an id and a name of their own.
const renameTaken = (
  state: OpenTypeFeaturesState,
  records: RawRecords
): RawRecords => {
  const existing = [...listNamed(state), ...state.features]
  const incoming = [...listNamed(records), ...records.features]
  const textById = new Map(existing.map((item) => [item.id, describe(item)]))
  const taken = new Set(
    incoming
      .filter(({ id }) => textById.has(id))
      .filter((item) => textById.get(item.id) !== describe(item))
      .map(({ id }) => id)
  )
  const names = new Map(listNamed(state).map((item) => [item.name, item.id]))
  if (
    taken.size === 0 &&
    listNamed(records).every(({ id, name }) => (names.get(name) ?? id) === id)
  ) {
    return records
  }
  // An equal record that points at a renamed one is no longer equal. A class
  // points at the classes inside it by name.
  const nameById = new Map(listNamed(records).map(({ id, name }) => [id, name]))
  const wordsById = new Map(
    incoming.flatMap(({ id }) => {
      const text = textById.get(id)
      return text ? [[id, new Set(text.split(NOT_WORD))]] : []
    })
  )
  for (let size = -1; size !== taken.size; ) {
    size = taken.size
    for (const item of incoming) {
      const words = wordsById.get(item.id)
      if (
        words &&
        [...taken].some((id) => {
          const name = nameById.get(id)
          return (
            item.id !== id &&
            (words.has(id) || (name?.startsWith('@') && words.has(name)))
          )
        })
      ) {
        taken.add(item.id)
      }
    }
  }

  const usedIds = new Set([...existing, ...incoming].map(({ id }) => id))
  const newIds = new Map([...taken].map((id) => [id, nextFree(id, usedIds)]))
  const renamed = JSON.parse(
    JSON.stringify(records),
    (_key, value: unknown) => {
      if (typeof value === 'string') return newIds.get(value) ?? value
      // Anchors are keyed by the id of their mark class.
      return value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(value).map(([key, item]) => [
              newIds.get(key) ?? key,
              item,
            ])
          )
        : value
    }
  ) as RawRecords
  const usedNames = new Set(
    [...listNamed(state), ...listNamed(records)].map(({ name }) => name)
  )
  const rename = <T extends { id: string; name: string }>(items: T[]) =>
    items.map((item) =>
      (names.get(item.name) ?? item.id) === item.id
        ? item
        : { ...item, name: nextFree(item.name, usedNames) }
    )
  const glyphClasses = rename(renamed.glyphClasses)
  const markClasses = rename(renamed.markClasses)
  const oldClasses = [...renamed.glyphClasses, ...renamed.markClasses]
  const newNames = new Map(
    [...glyphClasses, ...markClasses].map(({ name }, index) => [
      oldClasses[index].name,
      name,
    ])
  )
  return {
    ...renamed,
    glyphClasses: glyphClasses.map((item) => ({
      ...item,
      glyphs: item.glyphs.map((glyph) => newNames.get(glyph) ?? glyph),
    })),
    markClasses,
    lookups: renameInside(rename(renamed.lookups), newNames).map(
      (lookup, index) => {
        const oldId = records.lookups[index].id
        return lookup.id === oldId
          ? lookup
          : {
              ...lookup,
              rules: lookup.rules.map((rule) => ({
                ...rule,
                id: rule.id.replace(oldId, lookup.id),
              })),
            }
      }
    ),
  }
}

const withoutKnown = <T extends { id: string }>(known: T[], incoming: T[]) => {
  const ids = new Set(known.map(({ id }) => id))
  return incoming.filter(({ id }) => !ids.has(id))
}

export const mergeRawRecords = (
  state: OpenTypeFeaturesState,
  records: RawRecords
): { state: OpenTypeFeaturesState; added: RawRecords } => {
  const renamed = renameTaken(state, records)
  const added: RawRecords = {
    languageSystems: renamed.languageSystems.filter(
      (system) =>
        !state.languagesystems.some((known) =>
          isSameLanguageSystem(known, system)
        )
    ),
    glyphClasses: withoutKnown(state.glyphClasses, renamed.glyphClasses),
    markClasses: withoutKnown(state.markClasses, renamed.markClasses),
    lookups: withoutKnown(state.lookups, renamed.lookups),
    features: withoutKnown(state.features, renamed.features),
  }
  const base = added.languageSystems.reduce(addLanguageSystem, state)
  return {
    added,
    state: {
      ...base,
      glyphClasses: [...base.glyphClasses, ...added.glyphClasses],
      markClasses: [...base.markClasses, ...added.markClasses],
      lookups: [...base.lookups, ...added.lookups],
      features: [...base.features, ...added.features],
    },
  }
}
