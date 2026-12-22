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
  for (let size = -1; size !== taken.size; ) {
    size = taken.size
    for (const item of incoming) {
      const text = textById.get(item.id)
      if (
        text &&
        [...taken].some(
          (id) =>
            text.includes(`"${id}"`) ||
            (nameById.get(id)?.startsWith('@') &&
              item.id !== id &&
              text.includes(`"${nameById.get(id)}"`))
        )
      ) {
        taken.add(item.id)
      }
    }
  }

  const usedIds = new Set([...existing, ...incoming].map(({ id }) => id))
  const newIds = new Map([...taken].map((id) => [id, nextFree(id, usedIds)]))
  const renamed = JSON.parse(JSON.stringify(records), (_key, value: unknown) =>
    typeof value === 'string' ? (newIds.get(value) ?? value) : value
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
  const newNames = new Map(
    glyphClasses.map(({ name }, index) => [
      renamed.glyphClasses[index].name,
      name,
    ])
  )
  return {
    ...renamed,
    glyphClasses: glyphClasses.map((item) => ({
      ...item,
      glyphs: item.glyphs.map((glyph) => newNames.get(glyph) ?? glyph),
    })),
    markClasses: rename(renamed.markClasses),
    lookups: rename(renamed.lookups).map((lookup, index) => {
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
    }),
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
