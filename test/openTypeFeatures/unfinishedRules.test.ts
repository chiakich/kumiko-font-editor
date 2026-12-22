import { describe, expect, it } from 'vitest'
import {
  classifyRawFeatureTextSource,
  createEmptyOpenTypeFeaturesState,
  deriveOpenTypeExportWarnings,
  generateFea,
  hasBlockingExportWarnings,
  setRawFeatureTextSource,
  validateFeatures,
  type LigatureSubstitutionRule,
  type OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures'
import { deleteLookupRule } from '@/features/common/openTypeFeatures/utils/featureAuthoring'
import { updateLookupRule } from '@/features/common/openTypeFeatures/utils/ruleEditorState'
import { makeFontData } from './openTypeFeatureTestHelpers'

const warningsOf = (state: OpenTypeFeaturesState) =>
  deriveOpenTypeExportWarnings(state, {
    diagnostics: validateFeatures(state, makeFontData(['f', 'i', 'a', 'f_i'])),
  })

const importWithLigature = (extra = '') => {
  const state = classifyRawFeatureTextSource(
    setRawFeatureTextSource(
      createEmptyOpenTypeFeaturesState(),
      `lookup LIG { sub f i by f_i; } LIG;
       feature liga { lookup LIG; } liga; ${extra}`
    )
  )
  const lookup = state.lookups.find(({ rules }) =>
    rules.some((rule) => rule.kind === 'ligatureSubstitution')
  )!
  return { state, lookup, rule: lookup.rules[0] as LigatureSubstitutionRule }
}

describe('rules that are not finished', () => {
  it('are reported but do not stop the export', () => {
    const { state, lookup, rule } = importWithLigature()
    const warnings = warningsOf(
      updateLookupRule(state, lookup.id, { ...rule, components: ['f'] })
    )
    expect(warnings.map(({ code }) => code)).toContain('unfinished-rules')
    expect(hasBlockingExportWarnings(warnings)).toBe(false)
  })

  it('do not stop the export when a contextual rule needs their lookup', () => {
    const { state, lookup, rule } = importWithLigature(
      "feature calt { sub f' lookup LIG i' a; } calt;"
    )
    expect(hasBlockingExportWarnings(warningsOf(state))).toBe(false)
    for (const broken of [
      updateLookupRule(state, lookup.id, { ...rule, components: ['f'] }),
      deleteLookupRule(state, lookup.id, rule.id),
    ]) {
      expect(hasBlockingExportWarnings(warningsOf(broken))).toBe(false)
      expect(generateFea(broken).text).toContain("ignore sub f' i' a;")
    }
  })
})
