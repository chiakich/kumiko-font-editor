import { isRawFeatureTextClassified } from '@/lib/openTypeFeatures/rawFeatureSnippets'
import {
  getNestedLookupReferences,
  getRuleClassReferences,
  getRuleGlyphReferences,
} from '@/lib/openTypeFeatures/ruleReferences'
import type {
  FeatureRecord,
  OpenTypeFeaturesState,
  PairPositioningRule,
  Rule,
} from '@/lib/openTypeFeatures'
import type { FontData } from '@/domain'
import { getGlyphComponentGlyphIds } from '@/domain/glyphGeometryState'
import {
  addRuleToFeature,
  createFeature,
  nextNumberedTag,
  uniqueId,
} from '@/features/common/openTypeFeatures/utils/featureAuthoring'
import { updateLookupRule } from '@/features/common/openTypeFeatures/utils/ruleEditorState'
import {
  listAddableRuleKinds,
  listFeatureLookups,
  type RuleRow,
} from '@/features/common/openTypeFeatures/utils/ruleList'

export interface GlyphFeature {
  feature: FeatureRecord
  rows: RuleRow[]
}

// Repeats the alternates of every other feature.
const DERIVED_TAG = 'aalt'

const createRuleMatcher = (state: OpenTypeFeaturesState, glyphId: string) => {
  const classIds = new Set(
    state.glyphClasses
      .filter((glyphClass) => glyphClass.glyphs.includes(glyphId))
      .map((glyphClass) => glyphClass.id)
  )
  const markClassIds = new Set(
    state.markClasses
      .filter(({ marks }) => marks.some((mark) => mark.glyph === glyphId))
      .map((markClass) => markClass.id)
  )
  const lookupById = new Map(state.lookups.map((lookup) => [lookup.id, lookup]))
  const makesGlyph = (rule: Rule) =>
    rule.kind === 'singleSubstitution' && rule.replacement === glyphId
  return (rule: Rule) =>
    getRuleGlyphReferences(rule).includes(glyphId) ||
    getRuleClassReferences(rule).some((id) => classIds.has(id)) ||
    ((rule.kind === 'markToBase' || rule.kind === 'markToMark') &&
      Object.keys(rule.anchors).some((id) => markClassIds.has(id))) ||
    getNestedLookupReferences(rule).some((id) =>
      lookupById.get(id)?.rules.some(makesGlyph)
    )
}

// Every feature the glyph takes part in, with the rules that involve it.
export const listGlyphFeatures = (
  state: OpenTypeFeaturesState,
  glyphId: string
): GlyphFeature[] => {
  const matches = createRuleMatcher(state, glyphId)
  return state.features.flatMap((feature) => {
    if (feature.tag === DERIVED_TAG) {
      return []
    }
    const rows = listFeatureLookups(state, feature).flatMap((lookup) =>
      lookup.rules
        .filter(matches)
        .map((rule) => ({ key: `${lookup.id}:${rule.id}`, lookup, rule }))
    )
    return rows.length > 0 ? [{ feature, rows }] : []
  })
}

// Features kept as text, or holding a lookup that could not be read, cannot be
// searched for a glyph.
export const listUnsearchableTags = (state: OpenTypeFeaturesState) => [
  ...new Set([
    ...(isRawFeatureTextClassified(state)
      ? []
      : (state.rawFeatureSnippets ?? []).flatMap((snippet) =>
          snippet.kind === 'feature' && snippet.tag ? [snippet.tag] : []
        )),
    ...state.features.flatMap((feature) =>
      listFeatureLookups(state, feature).some(
        (lookup) => !lookup.editable && lookup.rules.length === 0
      )
        ? [feature.tag]
        : []
    ),
  ]),
]

const SUGGESTED_TAGS = ['salt', 'liga', 'dlig', 'calt', 'vert']

const isTarget = (rule: Rule, glyphId: string) =>
  (rule.kind === 'singleSubstitution' || rule.kind === 'singlePositioning') &&
  rule.target.kind === 'glyph' &&
  rule.target.glyph === glyphId

// Tags whose feature could take one more rule that starts from this glyph.
export const listTagsForGlyph = (
  state: OpenTypeFeaturesState,
  glyphId: string
): string[] => {
  const usedTags = new Set([
    ...state.features.map((feature) => feature.tag),
    ...(state.rawFeatureSnippets ?? []).flatMap((snippet) => snippet.tag ?? []),
  ])
  const existing = state.features
    .filter((feature) => {
      const [kind] = listAddableRuleKinds(state, feature)
      return (
        feature.tag !== DERIVED_TAG &&
        kind &&
        !listFeatureLookups(state, feature).some((lookup) =>
          lookup.rules.some(
            (rule) => rule.kind === kind && isTarget(rule, glyphId)
          )
        )
      )
    })
    .map((feature) => feature.tag)
  return [
    ...new Set([
      ...existing,
      ...SUGGESTED_TAGS.filter((tag) => !usedTags.has(tag)),
      ...[nextNumberedTag('ss', usedTags) ?? []].flat(),
    ]),
  ]
}

const startFromGlyph = (rule: Rule, glyphId: string): Rule => {
  const selector = { kind: 'glyph' as const, glyph: glyphId }
  switch (rule.kind) {
    case 'singleSubstitution':
    case 'singlePositioning':
      return { ...rule, target: selector }
    case 'ligatureSubstitution':
      return { ...rule, components: [glyphId, ''] }
    case 'pairPositioning':
      return { ...rule, left: selector }
    case 'contextualSubstitution':
      return { ...rule, input: [{ ...rule.input[0], selector }] }
    default:
      return rule
  }
}

export const addGlyphToFeature = (
  state: OpenTypeFeaturesState,
  tag: string,
  glyphId: string
): { state: OpenTypeFeaturesState; ruleId: string } | null => {
  const created = createFeature(state, tag)
  const feature = created?.state.features.find(
    (item) => item.id === created.featureId
  )
  const [kind] = feature ? listAddableRuleKinds(created!.state, feature) : []
  if (!created || !feature || !kind) {
    return null
  }
  const { state: added, ruleId } = addRuleToFeature(
    created.state,
    feature,
    kind
  )
  const lookup = added.lookups.find(({ rules }) =>
    rules.some((rule) => rule.id === ruleId)
  )!
  const rule = lookup.rules.find((item) => item.id === ruleId)!
  return {
    ruleId,
    state: updateLookupRule(added, lookup.id, startFromGlyph(rule, glyphId)),
  }
}

// Whether the pair gets its value from a class the glyph shares with others.
export const isSharedPair = (
  state: OpenTypeFeaturesState,
  rule: Rule,
  glyphId: string
): rule is PairPositioningRule =>
  rule.kind === 'pairPositioning' &&
  [rule.left, rule.right].some(
    (selector) =>
      selector.kind === 'class' &&
      state.glyphClasses
        .find((item) => item.id === selector.classId)
        ?.glyphs.includes(glyphId)
  )

const isGlyphPair = (rule: Rule): rule is PairPositioningRule =>
  rule.kind === 'pairPositioning' &&
  rule.left.kind === 'glyph' &&
  rule.right.kind === 'glyph'

// Two single glyphs win over classes, so this changes nothing for the rest.
export const addPairException = (
  state: OpenTypeFeaturesState,
  fontData: FontData | null,
  { lookup }: Pick<RuleRow, 'lookup'>,
  rule: PairPositioningRule,
  glyphId: string
): { state: OpenTypeFeaturesState; ruleId: string } => {
  const ruleId = uniqueId(
    `${rule.id}_glyph`,
    new Set(state.lookups.flatMap(({ rules }) => rules.map(({ id }) => id)))
  )
  const isGlyphOn = (side: 'left' | 'right') => {
    const selector = rule[side]
    return selector.kind === 'glyph'
      ? selector.glyph === glyphId
      : state.glyphClasses
          .find((item) => item.id === selector.classId)
          ?.glyphs.includes(glyphId)
  }
  const side = isGlyphOn('left') ? 'left' : 'right'
  const other = side === 'left' ? 'right' : 'left'
  const taken = new Map(
    lookup.rules.flatMap((item) => {
      if (!isGlyphPair(item)) return []
      const pair = { left: item.left, right: item.right } as Record<
        'left' | 'right',
        { glyph: string }
      >
      return pair[side].glyph === glyphId
        ? [[pair[other].glyph, item.id] as const]
        : []
    })
  )
  const partner = rule[other]
  if (partner.kind === 'glyph' && taken.has(partner.glyph)) {
    return { state, ruleId: taken.get(partner.glyph)! }
  }
  const partnerClass = state.glyphClasses.find(
    (item) => partner.kind === 'class' && item.id === partner.classId
  )
  const partnerGlyph =
    partner.kind === 'glyph'
      ? partner.glyph
      : partnerClass?.glyphs.find(
          (id) => !taken.has(id) && (!fontData || fontData.glyphs[id])
        )
  const exception: PairPositioningRule = {
    ...rule,
    id: ruleId,
    left: rule.left,
    right: rule.right,
    [side]: { kind: 'glyph', glyph: glyphId },
    [other]: { kind: 'glyph', glyph: partnerGlyph ?? '' },
  }
  return {
    ruleId,
    state: updateLookupRule(
      {
        ...state,
        lookups: state.lookups.map((item) =>
          item.id === lookup.id
            ? {
                ...item,
                // The first rule for a pair wins, so older exceptions stay ahead.
                rules: [
                  ...item.rules.filter(isGlyphPair),
                  exception,
                  ...item.rules.filter((other) => !isGlyphPair(other)),
                ],
              }
            : item
        ),
      },
      lookup.id,
      exception
    ),
  }
}

const getRuleOutputs = (rule: Rule): string[] => {
  switch (rule.kind) {
    case 'singleSubstitution':
    case 'ligatureSubstitution':
    case 'reverseChainingSingleSubstitution':
      return [rule.replacement]
    case 'alternateSubstitution':
      return rule.alternates
    case 'multipleSubstitution':
      return rule.replacement
    default:
      return []
  }
}

// Glyphs only the deleted rule could bring up: no character, no other rule and
// no component leads to them any more.
export const listOrphanedGlyphs = (
  state: OpenTypeFeaturesState,
  fontData: FontData,
  deleted: Rule
): string[] => {
  const candidates = new Set(
    getRuleOutputs(deleted).filter(
      (id) => fontData.glyphs[id] && !fontData.glyphs[id].unicodes?.length
    )
  )
  if (candidates.size === 0 || listUnsearchableTags(state).length > 0) {
    return []
  }
  const keep = (ids: readonly string[]) =>
    ids.forEach((id) => candidates.delete(id))
  state.lookups.forEach((lookup) =>
    lookup.rules.forEach((rule) => keep(getRuleGlyphReferences(rule)))
  )
  state.glyphClasses.forEach((glyphClass) => keep(glyphClass.glyphs))
  state.markClasses.forEach(({ marks }) =>
    keep(marks.map(({ glyph }) => glyph))
  )
  Object.values(state.gdef?.glyphClasses ?? {}).forEach(keep)
  keep((state.gdef?.ligatureCarets ?? []).map(({ glyph }) => glyph))
  ;[
    ...(state.gdef?.markGlyphSets ?? []),
    ...(state.gdef?.markAttachClasses ?? []),
  ].forEach(({ glyphs }) => keep(glyphs))
  if (candidates.size > 0) {
    Object.values(fontData.glyphs).forEach((glyph) =>
      keep(getGlyphComponentGlyphIds(glyph))
    )
  }
  return [...candidates]
}
