import {
  getFeatureGroup,
  isVerticalFeature,
  type ContextualRule,
  type FeatureRecord,
  type GlyphSelector,
  type LookupRecord,
  type OpenTypeFeaturesState,
  type Rule,
} from '@/lib/openTypeFeatures'
import {
  getRuleClassReferences,
  getRuleGlyphReferences,
} from '@/lib/openTypeFeatures/ruleReferences'
import type { FontData } from '@/domain'
import {
  isCreatableRuleKind,
  type CreatableRuleKind,
} from '@/features/common/openTypeFeatures/utils/featureAuthoring'

export interface RuleRow {
  key: string
  lookup: LookupRecord
  rule: Rule
}

export interface RuleSection {
  key: string
  kind: Rule['kind']
  // Set when the rules only apply to some of the feature's languages.
  languages: string | null
  rows: RuleRow[]
}

export const listFeatureLookups = (
  state: OpenTypeFeaturesState,
  feature: FeatureRecord
) => {
  const lookupById = new Map(state.lookups.map((lookup) => [lookup.id, lookup]))
  return [...new Set(feature.entries.flatMap((entry) => entry.lookupIds))]
    .map((lookupId) => lookupById.get(lookupId))
    .filter((lookup): lookup is LookupRecord => Boolean(lookup))
}

export const describeLanguages = (feature: FeatureRecord, lookupId: string) => {
  const entries = feature.entries.filter((entry) =>
    entry.lookupIds.includes(lookupId)
  )
  return entries.length === feature.entries.length
    ? null
    : entries
        .map((entry) => `${entry.script}/${entry.language.trim()}`)
        .join('、')
}

export const buildRuleSections = (
  state: OpenTypeFeaturesState,
  feature: FeatureRecord,
  accepts: (row: RuleRow) => boolean = () => true
): RuleSection[] => {
  const sections = new Map<string, RuleSection>()
  for (const lookup of listFeatureLookups(state, feature)) {
    const languages = describeLanguages(feature, lookup.id)
    for (const rule of lookup.rules) {
      const row = { key: `${lookup.id}:${rule.id}`, lookup, rule }
      if (!accepts(row)) {
        continue
      }
      const key = `${languages ?? ''}:${rule.kind}`
      const section = sections.get(key)
      if (section) {
        section.rows.push(row)
      } else {
        sections.set(key, { key, kind: rule.kind, languages, rows: [row] })
      }
    }
  }
  return [...sections.values()]
}

const toCharacter = (unicode: string) => {
  const codePoint = Number.parseInt(unicode, 16)
  return codePoint > 0 && codePoint <= 0x10ffff
    ? String.fromCodePoint(codePoint)
    : null
}

// Finds rules by glyph name, by the character a glyph stands for, or by class.
export const createRuleFilter = (
  state: OpenTypeFeaturesState,
  fontData: FontData | null,
  query: string
) => {
  const text = query.trim()
  const needle = text.toLowerCase()
  const classById = new Map(state.glyphClasses.map((item) => [item.id, item]))
  const isExactly = (glyphId: string) =>
    glyphId === text ||
    Boolean(
      fontData?.glyphs[glyphId]?.unicodes?.some(
        (unicode) => toCharacter(unicode) === text
      )
    )
  // One character means that character; as part of a name it matches far more.
  const isCharacter = [...text].length === 1 && text !== '@'
  const matchesGlyph = (glyphId: string) =>
    isExactly(glyphId) ||
    (!isCharacter && glyphId.toLowerCase().includes(needle))
  const matchesClass = (classId: string) => {
    const glyphClass = classById.get(classId)
    return Boolean(
      glyphClass?.glyphs.some(isExactly) ||
      (!isCharacter && glyphClass?.name.toLowerCase().includes(needle))
    )
  }
  return ({ rule }: RuleRow) =>
    needle === '' ||
    getRuleGlyphReferences(rule).some(matchesGlyph) ||
    getRuleClassReferences(rule).some(matchesClass)
}

const MOVES_SINGLE_GLYPHS = new Set(
  'palt halt vpal vhal valt cpsp lfbd rtbd'.split(' ')
)
const HAS_NO_RULE_EDITOR = new Set('mark mkmk abvm blwm curs'.split(' '))
const CONTEXTUAL = new Set(['calt', 'rclt'])
const FRACTIONS = new Set(['frac', 'afrc'])

const getUsualRuleKinds = (tag: string): CreatableRuleKind[] => {
  if (HAS_NO_RULE_EDITOR.has(tag)) {
    return []
  }
  if (MOVES_SINGLE_GLYPHS.has(tag)) {
    return ['singlePositioning']
  }
  if (tag === 'chws' || tag === 'vchw') {
    return ['pairPositioning']
  }
  if (FRACTIONS.has(tag)) {
    return [
      'singleSubstitution',
      'ligatureSubstitution',
      'contextualSubstitution',
    ]
  }
  switch (getFeatureGroup(tag)) {
    case 'ligatures':
      return ['ligatureSubstitution']
    case 'spacing':
      return ['pairPositioning']
    case 'language':
      return CONTEXTUAL.has(tag)
        ? ['contextualSubstitution']
        : [
            'singleSubstitution',
            'ligatureSubstitution',
            'contextualSubstitution',
          ]
    case 'other':
      return [
        'singleSubstitution',
        'ligatureSubstitution',
        'pairPositioning',
        'singlePositioning',
        'contextualSubstitution',
      ]
    default:
      return ['singleSubstitution']
  }
}

// What a feature is normally made of, plus whatever it already contains.
export const listAddableRuleKinds = (
  state: OpenTypeFeaturesState,
  feature: FeatureRecord
): CreatableRuleKind[] => [
  ...new Set([
    ...getUsualRuleKinds(feature.tag),
    ...listFeatureLookups(state, feature)
      .flatMap((lookup) => lookup.rules)
      .map((rule) => rule.kind)
      .filter(isCreatableRuleKind),
  ]),
]

export const getAdvanceField = (tag: string): 'xAdvance' | 'yAdvance' =>
  isVerticalFeature(tag) ? 'yAdvance' : 'xAdvance'

const includesGlyph = (
  selector: GlyphSelector,
  glyphId: string,
  state: OpenTypeFeaturesState
) =>
  selector.kind === 'glyph'
    ? selector.glyph === glyphId
    : Boolean(
        state.glyphClasses
          .find((item) => item.id === selector.classId)
          ?.glyphs.includes(glyphId)
      )

// The glyph a lookup turns one input of a contextual rule into. Null when it
// does nothing to that glyph alone.
export const getContextReplacement = (
  input: ContextualRule['input'][number],
  sampleGlyphId: string | null,
  state: OpenTypeFeaturesState
) => {
  if (!sampleGlyphId) {
    return null
  }
  let glyphId = sampleGlyphId
  for (const lookupId of input.lookupIds ?? []) {
    const rule = state.lookups
      .find((lookup) => lookup.id === lookupId)
      ?.rules.find(
        (candidate) =>
          candidate.kind === 'singleSubstitution' &&
          includesGlyph(candidate.target, glyphId, state)
      )
    if (rule?.kind === 'singleSubstitution') {
      glyphId = rule.replacement
    }
  }
  return glyphId === sampleGlyphId ? null : glyphId
}

export const getSampleGlyph = (
  selector: GlyphSelector,
  state: OpenTypeFeaturesState,
  fontData: FontData | null
) => {
  if (selector.kind === 'glyph') {
    return selector.glyph || null
  }
  const glyphs =
    state.glyphClasses.find((item) => item.id === selector.classId)?.glyphs ??
    []
  return glyphs.find((id) => fontData?.glyphs[id]) ?? glyphs[0] ?? null
}
