import {
  getFeatureGroup,
  isAlternateFormFeature,
} from '@/lib/openTypeFeatures/featureCatalog'
import {
  createLookupSuggestion,
  makeSingleSubstitutionRule,
} from '@/lib/openTypeFeatures/autoFeatureLookup'
import {
  getGlyphBaseName,
  getGlyphSuffix,
  isLowercaseGlyph,
  isUppercaseGlyph,
} from '@/lib/openTypeFeatures/glyphNames'
import type {
  AutoFeatureSuggestion,
  OpenTypeFeaturesState,
  Rule,
} from '@/lib/openTypeFeatures/types'
import type { FontData, GlyphData } from '@/domain'

const featureForSuffix = (suffix: string) => {
  if (suffix === '.osf') return 'onum'
  if (suffix === '.lf') return 'lnum'
  if (suffix === '.tf') return 'tnum'
  const tag = suffix.slice(1)
  return isAlternateFormFeature(tag) ? tag : null
}

const smallCapsFeatureForGlyph = (
  sourceGlyph: GlyphData | undefined,
  suffix: string
) => {
  if (suffix !== '.sc' || !sourceGlyph) return null
  if (isLowercaseGlyph(sourceGlyph)) return 'smcp'
  if (isUppercaseGlyph(sourceGlyph)) return 'c2sc'
  return null
}

const acceptsFeature = (state: OpenTypeFeaturesState, featureTag: string) => {
  if (getFeatureGroup(featureTag) !== 'figures') {
    return state.autoFeatureConfig.stylisticSets
  }
  return Boolean(
    state.autoFeatureConfig[featureTag as keyof typeof state.autoFeatureConfig]
  )
}

export const buildSuffixSuggestions = (
  fontData: FontData,
  state: OpenTypeFeaturesState
): AutoFeatureSuggestion[] => {
  if (!state.autoFeatureConfig.enabled) return []

  const rulesByFeature = new Map<string, Rule[]>()
  const seen = new Set<string>()

  for (const glyph of Object.values(fontData.glyphs)) {
    const suffix = getGlyphSuffix(glyph.name)
    if (!suffix) continue
    const sourceName = getGlyphBaseName(glyph.name)
    const sourceGlyph = fontData.glyphs[sourceName]
    if (!sourceGlyph) continue

    const featureTag =
      smallCapsFeatureForGlyph(sourceGlyph, suffix) ?? featureForSuffix(suffix)
    if (!featureTag || !acceptsFeature(state, featureTag)) continue
    // `.tf` and `.tnum` both mean tnum, and two rules for one glyph would stop
    // the whole font from compiling.
    const key = `${featureTag} ${sourceName}`
    if (seen.has(key)) continue
    seen.add(key)

    const rules = rulesByFeature.get(featureTag) ?? []
    rules.push(
      makeSingleSubstitutionRule({
        source: sourceName,
        replacement: glyph.name,
        featureTag,
        generator:
          featureTag === 'smcp' || featureTag === 'c2sc'
            ? 'small-caps'
            : getFeatureGroup(featureTag) !== 'figures'
              ? 'glyph-suffix'
              : 'numerals',
        reason: `Glyph suffix "${suffix}" maps "${sourceName}" to "${glyph.name}".`,
      })
    )
    rulesByFeature.set(featureTag, rules)
  }

  return [...rulesByFeature.entries()].map(([featureTag, rules]) =>
    createLookupSuggestion({
      featureTag,
      lookupType: 'singleSubst',
      table: 'GSUB',
      rules,
      reason: `Generated ${rules.length} ${featureTag} substitution rule${rules.length === 1 ? '' : 's'} from glyph suffixes.`,
      generator:
        featureTag === 'smcp' || featureTag === 'c2sc'
          ? 'small-caps'
          : getFeatureGroup(featureTag) !== 'figures'
            ? 'glyph-suffix'
            : 'numerals',
    })
  )
}
