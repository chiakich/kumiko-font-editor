import { makeLanguageSystemId } from '@/lib/openTypeFeatures/rawFeatureTextUtils'
import { toStableIdPart } from '@/lib/openTypeFeatures/ids'
import type {
  FeatureEntry,
  OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures/types'

export type LanguageSystemTags = Pick<FeatureEntry, 'script' | 'language'>

const DEFAULT_SYSTEM: LanguageSystemTags = { script: 'DFLT', language: 'dflt' }

export const isSameLanguageSystem = (
  left: LanguageSystemTags,
  right: LanguageSystemTags
) =>
  left.script.trim() === right.script.trim() &&
  left.language.trim() === right.language.trim()

// Text in a script the font has a table for never falls back to DFLT, so a new
// feature has to be listed under every one of these to have an effect.
export const listLanguageSystems = (
  state: OpenTypeFeaturesState
): LanguageSystemTags[] => {
  const systems = [DEFAULT_SYSTEM]
  for (const { script, language } of [
    ...state.languagesystems,
    ...state.features.flatMap((feature) => feature.entries),
  ]) {
    const system = { script, language }
    if (!systems.some((known) => isSameLanguageSystem(known, system))) {
      systems.push(system)
    }
  }
  return systems
}

export const addLookupToEntries = (
  entries: FeatureEntry[],
  systems: readonly LanguageSystemTags[],
  lookupId: string | null,
  featureTag: string
): FeatureEntry[] => {
  const lookupIds = lookupId ? [lookupId] : []
  const isTarget = (entry: FeatureEntry) =>
    systems.some((system) => isSameLanguageSystem(system, entry))
  return [
    ...entries.map((entry) =>
      isTarget(entry)
        ? {
            ...entry,
            lookupIds: [...new Set([...entry.lookupIds, ...lookupIds])],
          }
        : entry
    ),
    ...systems
      .filter(
        (system) =>
          !entries.some((entry) => isSameLanguageSystem(system, entry))
      )
      .map(({ script, language }) => ({
        id: `entry_${featureTag}_${toStableIdPart(script)}_${toStableIdPart(language)}`,
        script,
        language,
        lookupIds,
      })),
  ]
}

// Text in the new language system stops using the more general one, so every
// feature that worked there has to be listed again.
export const addLanguageSystem = (
  state: OpenTypeFeaturesState,
  system: LanguageSystemTags
): OpenTypeFeaturesState => {
  if (
    listLanguageSystems(state).some((known) =>
      isSameLanguageSystem(known, system)
    )
  ) {
    return state
  }
  return {
    ...state,
    languagesystems: [
      ...state.languagesystems,
      { id: makeLanguageSystemId(system.script, system.language), ...system },
    ],
    features: state.features.map((feature) => {
      const inherited =
        feature.entries.find((entry) =>
          isSameLanguageSystem(entry, { ...system, language: 'dflt' })
        ) ??
        feature.entries.find((entry) =>
          isSameLanguageSystem(entry, DEFAULT_SYSTEM)
        )
      return inherited
        ? {
            ...feature,
            entries: [
              ...feature.entries,
              {
                ...inherited,
                ...system,
                id: `entry_${feature.tag}_${toStableIdPart(system.script)}_${toStableIdPart(system.language)}`,
              },
            ],
          }
        : feature
    }),
  }
}
