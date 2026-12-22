import { buildLigatureSuggestions } from '@/lib/openTypeFeatures/buildLigatureSuggestions'
import { buildLocalizedSuggestions } from '@/lib/openTypeFeatures/buildLocalizedSuggestions'
import { buildMarkSuggestions } from '@/lib/openTypeFeatures/buildMarkSuggestions'
import { buildSuffixSuggestions } from '@/lib/openTypeFeatures/buildSuffixSuggestions'
import { isSameLanguageSystem } from '@/lib/openTypeFeatures/languageSystems'
import type {
  AutoFeatureSuggestion,
  OpenTypeFeaturesState,
  Rule,
} from '@/lib/openTypeFeatures/types'
import type { FontData } from '@/domain'

const suggestionTouchesUserOverride = (
  suggestion: AutoFeatureSuggestion,
  state: OpenTypeFeaturesState
) => {
  const suggestedRuleIds = new Set(suggestion.ruleIds)
  return state.lookups.some((lookup) =>
    lookup.rules.some(
      (rule) => suggestedRuleIds.has(rule.id) && rule.meta.userOverridden
    )
  )
}

// The glyphs a rule reacts to, one key for each; null for other rule kinds.
const getInputKeys = (
  rule: Rule,
  classGlyphs: ReadonlyMap<string, readonly string[]>
) => {
  if (rule.kind === 'ligatureSubstitution') {
    return [rule.components.join(' ')]
  }
  if (rule.kind === 'singleSubstitution') {
    return rule.target.kind === 'glyph'
      ? [rule.target.glyph]
      : (classGlyphs.get(rule.target.classId) ?? [])
  }
  if (
    rule.kind === 'alternateSubstitution' ||
    rule.kind === 'multipleSubstitution'
  ) {
    return [rule.target]
  }
  return null
}

const withoutCoveredRules = (
  suggestion: AutoFeatureSuggestion,
  state: OpenTypeFeaturesState,
  classGlyphs: ReadonlyMap<string, readonly string[]>
): AutoFeatureSuggestion => {
  const lookupIds = new Set(
    state.features
      .filter((feature) => feature.tag === suggestion.featureTag)
      .flatMap((feature) => feature.entries)
      .filter(
        (entry) =>
          !suggestion.languageSystem ||
          isSameLanguageSystem(entry, suggestion.languageSystem)
      )
      .flatMap((entry) => entry.lookupIds)
  )
  const coveredKeys = new Set<string>()
  const coveredIds = new Set<string>()
  for (const lookup of state.lookups) {
    if (!lookupIds.has(lookup.id)) continue
    for (const rule of lookup.rules) {
      coveredIds.add(rule.id)
      getInputKeys(rule, classGlyphs)?.forEach((key) => coveredKeys.add(key))
    }
  }
  const rules = suggestion.lookup.rules.filter((rule) => {
    const keys = getInputKeys(rule, classGlyphs)
    return (
      !coveredIds.has(rule.id) && !keys?.some((key) => coveredKeys.has(key))
    )
  })
  return rules.length === suggestion.lookup.rules.length
    ? suggestion
    : {
        ...suggestion,
        lookup: { ...suggestion.lookup, rules },
        ruleIds: rules.map((rule) => rule.id),
      }
}

export const buildAutoFeatureSuggestions = (
  fontData: FontData,
  state: OpenTypeFeaturesState
): AutoFeatureSuggestion[] => {
  if (!state.autoFeatureConfig.enabled) return []
  const ignoredIds = new Set(state.ignoredSuggestionIds)
  const classGlyphs = new Map(
    state.glyphClasses.map((item) => [item.id, item.glyphs])
  )
  return [
    ...buildLigatureSuggestions(fontData, state),
    ...buildSuffixSuggestions(fontData, state),
    ...buildLocalizedSuggestions(fontData, state),
    // Kerning no longer needs a suggestion: project kerning data is
    // synthesized into the kern feature at every compile (synthesizeKerning).
    ...buildMarkSuggestions(fontData, state),
  ]
    .map((suggestion) => withoutCoveredRules(suggestion, state, classGlyphs))
    .filter(
      (suggestion) =>
        !ignoredIds.has(suggestion.id) &&
        !suggestionTouchesUserOverride(suggestion, state) &&
        suggestion.lookup.rules.length > 0
    )
}
