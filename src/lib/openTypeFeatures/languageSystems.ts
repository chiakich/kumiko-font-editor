import { toStableIdPart } from '@/lib/openTypeFeatures/ids'
import { makeLanguageSystemId } from '@/lib/openTypeFeatures/rawFeatureTextUtils'
import type {
  FeatureEntry,
  FeatureRecord,
  LookupRecord,
  OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures/types'

type LayoutTable = LookupRecord['table']
export type LanguageSystemTags = Pick<FeatureEntry, 'script' | 'language'>

const DEFAULT_SYSTEM: LanguageSystemTags = { script: 'DFLT', language: 'dflt' }

export const isSameLanguageSystem = (
  left: LanguageSystemTags,
  right: LanguageSystemTags
) =>
  left.script.trim() === right.script.trim() &&
  left.language.trim() === right.language.trim()

const getTableLookupIds = (state: OpenTypeFeaturesState, table: LayoutTable) =>
  new Set(
    state.lookups
      .filter((lookup) => lookup.table === table)
      .map((lookup) => lookup.id)
  )

const listSystems = (
  features: readonly FeatureRecord[],
  tableLookupIds: ReadonlySet<string>
) => {
  const systems: LanguageSystemTags[] = []
  for (const { script, language, lookupIds } of features.flatMap(
    (feature) => feature.entries
  )) {
    const system = { script, language }
    if (
      lookupIds.some((id) => tableLookupIds.has(id)) &&
      !systems.some((known) => isSameLanguageSystem(known, system))
    ) {
      systems.push(system)
    }
  }
  return systems
}

const addLookups = (
  feature: FeatureRecord,
  system: LanguageSystemTags,
  lookupIds: readonly string[]
): FeatureRecord => {
  const { script, language } = system
  const hasEntry = feature.entries.some((entry) =>
    isSameLanguageSystem(entry, system)
  )
  return {
    ...feature,
    entries: hasEntry
      ? feature.entries.map((entry) =>
          isSameLanguageSystem(entry, system)
            ? {
                ...entry,
                lookupIds: [...new Set([...entry.lookupIds, ...lookupIds])],
              }
            : entry
        )
      : [
          ...feature.entries,
          {
            id: `entry_${feature.tag}_${toStableIdPart(script)}_${toStableIdPart(language)}`,
            script,
            language,
            lookupIds: [...lookupIds],
          },
        ],
  }
}

// Registers a new lookup wherever text can reach the feature. Text in a script
// the table knows never falls back to DFLT, so a feature that is new to the
// table needs every script the table has. It must not bring in any other: that
// script would then lose the features it still gets from DFLT. GSUB and GPOS
// have separate script lists.
export const registerLookup = (
  state: OpenTypeFeaturesState,
  feature: FeatureRecord,
  lookup: Pick<LookupRecord, 'id' | 'table'>
): FeatureRecord => {
  const tableLookupIds = getTableLookupIds(state, lookup.table)
  const own = listSystems([feature], tableLookupIds)
  const systems =
    own.length > 0
      ? own
      : listSystems(
          state.features.filter((item) => item.isActive),
          tableLookupIds
        )
  return [DEFAULT_SYSTEM, ...systems].reduce(
    (result, system) => addLookups(result, system, [lookup.id]),
    feature
  )
}

export const registerLookupForLanguage = (
  feature: FeatureRecord,
  system: LanguageSystemTags,
  lookupId: string
) => addLookups(feature, system, [lookupId])

const inheritFeatures = (
  state: OpenTypeFeaturesState,
  system: LanguageSystemTags,
  table: LayoutTable
): OpenTypeFeaturesState => {
  const tableLookupIds = getTableLookupIds(state, table)
  const known = listSystems(
    state.features.filter((feature) => feature.isActive),
    tableLookupIds
  )
  if (known.some((item) => isSameLanguageSystem(item, system))) {
    return state
  }
  const general = { ...system, language: 'dflt' }
  // A script the table already has does not use DFLT either.
  const source = known.some((item) => isSameLanguageSystem(item, general))
    ? general
    : DEFAULT_SYSTEM
  return {
    ...state,
    features: state.features.map((feature) => {
      const lookupIds =
        feature.entries
          .find((entry) => isSameLanguageSystem(entry, source))
          ?.lookupIds.filter((id) => tableLookupIds.has(id)) ?? []
      return lookupIds.length > 0
        ? addLookups(feature, system, lookupIds)
        : feature
    }),
  }
}

// Text in the new language system stops using the more general one, so every
// feature that worked there has to be listed again. That goes for both tables:
// the kerning generated for the project joins every declared system.
export const addLanguageSystem = (
  state: OpenTypeFeaturesState,
  system: LanguageSystemTags
): OpenTypeFeaturesState => {
  const inherited = inheritFeatures(
    inheritFeatures(state, system, 'GSUB'),
    system,
    'GPOS'
  )
  return state.languagesystems.some((known) =>
    isSameLanguageSystem(known, system)
  )
    ? inherited
    : {
        ...inherited,
        languagesystems: [
          ...state.languagesystems,
          {
            id: makeLanguageSystemId(system.script, system.language),
            ...system,
          },
        ],
      }
}
