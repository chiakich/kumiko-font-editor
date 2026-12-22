import { makeFeatureId } from '@/lib/openTypeFeatures/ids'
import {
  addLanguageSystem,
  registerLookup,
  registerLookupForLanguage,
} from '@/lib/openTypeFeatures/languageSystems'
import type {
  AutoFeatureSuggestion,
  FeatureRecord,
  GlyphClass,
  MarkClass,
  OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures/types'

const mergeById = <T extends { id: string }>(existing: T[], incoming: T[]) => {
  const existingIds = new Set(existing.map((item) => item.id))
  return [...existing, ...incoming.filter((item) => !existingIds.has(item.id))]
}

export const applyAutoFeatureSuggestion = (
  currentState: OpenTypeFeaturesState,
  suggestion: AutoFeatureSuggestion
): OpenTypeFeaturesState => {
  const { featureTag, languageSystem } = suggestion
  const state = languageSystem
    ? [{ ...languageSystem, language: 'dflt' }, languageSystem].reduce(
        (current, system) =>
          addLanguageSystem(current, system, suggestion.lookup.table),
        currentState
      )
    : currentState
  const existingFeature = state.features.find(
    (feature) => feature.tag === featureTag
  )
  const existingLookup = state.lookups.find(
    (lookup) => lookup.id === suggestion.lookup.id
  )
  const nextLookup = existingLookup
    ? state.lookups.map((lookup) =>
        lookup === existingLookup
          ? {
              ...lookup,
              rules: mergeById(lookup.rules, suggestion.lookup.rules),
            }
          : lookup
      )
    : [...state.lookups, suggestion.lookup]

  const addLookup = (feature: FeatureRecord) =>
    languageSystem
      ? registerLookupForLanguage(feature, languageSystem, suggestion.lookup.id)
      : registerLookup(state, feature, suggestion.lookup)
  const nextFeatures = existingFeature
    ? state.features.map((feature) =>
        feature.id === existingFeature.id
          ? addLookup({
              ...feature,
              origin: feature.origin === 'manual' ? 'mixed' : feature.origin,
            })
          : feature
      )
    : [
        ...state.features,
        addLookup({
          id: makeFeatureId(featureTag),
          tag: featureTag,
          isActive: true,
          entries: [],
          origin: 'auto',
        }),
      ]

  return {
    ...state,
    features: nextFeatures,
    lookups: nextLookup,
    glyphClasses: mergeById<GlyphClass>(
      state.glyphClasses,
      suggestion.glyphClasses ?? []
    ),
    markClasses: mergeById<MarkClass>(
      state.markClasses,
      suggestion.markClasses ?? []
    ),
  }
}

export const ignoreAutoFeatureSuggestion = (
  state: OpenTypeFeaturesState,
  suggestion: AutoFeatureSuggestion
): OpenTypeFeaturesState => ({
  ...state,
  ignoredSuggestionIds: Array.from(
    new Set([...state.ignoredSuggestionIds, suggestion.id])
  ),
})
