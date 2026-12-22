import {
  isVerticalFeature,
  type FeatureRecord,
  type GposLookupType,
  type GsubLookupType,
  type LookupRecord,
  type OpenTypeFeaturesState,
  type Rule,
} from '@/lib/openTypeFeatures'
import { isRawFeatureTextClassified } from '@/lib/openTypeFeatures/rawFeatureSnippets'
import { registerLookup } from '@/lib/openTypeFeatures/languageSystems'
import { getNestedLookupReferences } from '@/lib/openTypeFeatures/ruleReferences'

// The rule kinds the visual editor can author from scratch. Everything else
// still enters through FEA code or import.
export type CreatableRuleKind =
  | 'singleSubstitution'
  | 'ligatureSubstitution'
  | 'pairPositioning'
  | 'singlePositioning'
  | 'contextualSubstitution'

interface RuleShape {
  table: 'GSUB' | 'GPOS'
  lookupType: GsubLookupType | GposLookupType
  makeBlankRule: (id: string, tag: string) => Rule
}

const RULE_SHAPES: Record<CreatableRuleKind, RuleShape> = {
  singleSubstitution: {
    table: 'GSUB',
    lookupType: 'singleSubst',
    makeBlankRule: (id) => ({
      id,
      kind: 'singleSubstitution',
      target: { kind: 'glyph', glyph: '' },
      replacement: '',
      meta: { origin: 'manual', userOverridden: true, dirty: true },
    }),
  },
  ligatureSubstitution: {
    table: 'GSUB',
    lookupType: 'ligatureSubst',
    makeBlankRule: (id) => ({
      id,
      kind: 'ligatureSubstitution',
      components: [],
      replacement: '',
      meta: { origin: 'manual', userOverridden: true, dirty: true },
    }),
  },
  pairPositioning: {
    table: 'GPOS',
    lookupType: 'pairPos',
    makeBlankRule: (id, tag) => ({
      id,
      kind: 'pairPositioning',
      left: { kind: 'glyph', glyph: '' },
      right: { kind: 'glyph', glyph: '' },
      firstValue: isVerticalFeature(tag) ? { yAdvance: 0 } : { xAdvance: 0 },
      meta: { origin: 'manual', userOverridden: true, dirty: true },
    }),
  },
  singlePositioning: {
    table: 'GPOS',
    lookupType: 'singlePos',
    makeBlankRule: (id, tag) => ({
      id,
      kind: 'singlePositioning',
      target: { kind: 'glyph', glyph: '' },
      value: isVerticalFeature(tag) ? { yAdvance: 0 } : { xAdvance: 0 },
      meta: { origin: 'manual', userOverridden: true, dirty: true },
    }),
  },
  contextualSubstitution: {
    table: 'GSUB',
    lookupType: 'chainingContextSubst',
    makeBlankRule: (id) => ({
      id,
      kind: 'contextualSubstitution',
      mode: 'chaining',
      backtrack: [],
      input: [{ selector: { kind: 'glyph', glyph: '' }, lookupIds: [] }],
      lookahead: [],
      meta: { origin: 'manual', userOverridden: true, dirty: true },
    }),
  },
}

export const isCreatableRuleKind = (
  kind: Rule['kind']
): kind is CreatableRuleKind => kind in RULE_SHAPES

export const VALID_FEATURE_TAG = /^[a-z][a-z0-9]{3}$/

// Ids only need to be unique within the state; a numeric suffix over the
// existing set keeps them readable and deterministic per call.
export const uniqueId = (prefix: string, existing: ReadonlySet<string>) => {
  let index = 1
  while (existing.has(`${prefix}_${index}`)) {
    index += 1
  }
  return `${prefix}_${index}`
}

export const nextNumberedTag = (
  prefix: 'ss' | 'cv',
  used: ReadonlySet<string>
) => {
  const last = prefix === 'ss' ? 20 : 99
  for (let number = 1; number <= last; number += 1) {
    const tag = `${prefix}${String(number).padStart(2, '0')}`
    if (!used.has(tag)) {
      return tag
    }
  }
  return null
}

const collectRuleIds = (state: OpenTypeFeaturesState) =>
  new Set(state.lookups.flatMap((lookup) => lookup.rules.map((r) => r.id)))

// Adds a blank rule of the given kind to the feature: reuses the feature's
// last editable lookup of the matching type, or creates one.
export function addRuleToFeature(
  state: OpenTypeFeaturesState,
  feature: FeatureRecord,
  kind: CreatableRuleKind
): { state: OpenTypeFeaturesState; ruleId: string } {
  const shape = RULE_SHAPES[kind]
  const ruleId = uniqueId(`rule_${feature.tag}_manual`, collectRuleIds(state))
  const rule = shape.makeBlankRule(ruleId, feature.tag)

  const featureLookupIds = new Set(
    feature.entries.flatMap((entry) => entry.lookupIds)
  )
  const target = [...state.lookups]
    .reverse()
    .find(
      (lookup) =>
        featureLookupIds.has(lookup.id) &&
        lookup.editable &&
        lookup.table === shape.table &&
        lookup.lookupType === shape.lookupType
    )

  if (target) {
    return {
      ruleId,
      state: {
        ...state,
        lookups: state.lookups.map((lookup) =>
          lookup.id === target.id
            ? { ...lookup, rules: [...lookup.rules, rule] }
            : lookup
        ),
      },
    }
  }

  const lookupId = uniqueId(
    `lookup_${feature.tag}_manual`,
    new Set(state.lookups.map((lookup) => lookup.id))
  )
  const lookup: LookupRecord = {
    id: lookupId,
    name: lookupId,
    table: shape.table,
    lookupType: shape.lookupType,
    lookupFlag: {},
    rules: [rule],
    editable: true,
    origin: 'manual',
  }
  return {
    ruleId,
    state: {
      ...state,
      lookups: [...state.lookups, lookup],
      features: state.features.map((candidate) =>
        candidate.id === feature.id
          ? registerLookup(state, candidate, lookup)
          : candidate
      ),
    },
  }
}

export function deleteLookupRule(
  state: OpenTypeFeaturesState,
  lookupId: string,
  ruleId: string
): OpenTypeFeaturesState {
  const deleted = state.lookups
    .find((lookup) => lookup.id === lookupId)
    ?.rules.find((rule) => rule.id === ruleId)
  const lookups = state.lookups.map(
    (lookup): LookupRecord =>
      lookup.id === lookupId
        ? {
            ...lookup,
            origin: lookup.origin === 'unsupported' ? lookup.origin : 'manual',
            rules: lookup.rules.filter((rule) => rule.id !== ruleId),
          }
        : lookup
  )
  // Lookups written only for this rule go with it.
  const helperIds = new Set(deleted ? getNestedLookupReferences(deleted) : [])
  const usedIds = new Set([
    ...state.features.flatMap((feature) =>
      feature.entries.flatMap((entry) => entry.lookupIds)
    ),
    ...lookups.flatMap((lookup) =>
      lookup.rules.flatMap(getNestedLookupReferences)
    ),
  ])
  return {
    ...state,
    lookups: lookups.filter(
      ({ id, origin }) =>
        !helperIds.has(id) || usedIds.has(id) || origin !== 'manual'
    ),
  }
}

// Creates an empty manual feature for the tag, or returns the one it has.
export function createFeature(
  state: OpenTypeFeaturesState,
  tag: string
): { state: OpenTypeFeaturesState; featureId: string } | null {
  if (!VALID_FEATURE_TAG.test(tag)) {
    return null
  }
  const existing = state.features.find((feature) => feature.tag === tag)
  if (existing) {
    return { state, featureId: existing.id }
  }
  const featureId = uniqueId(
    `feature_${tag}`,
    new Set(state.features.map((feature) => feature.id))
  )
  return {
    featureId,
    state: {
      ...state,
      features: [
        ...state.features,
        {
          id: featureId,
          tag,
          isActive: true,
          origin: 'manual',
          entries: [],
        },
      ],
    },
  }
}

export function deleteFeature(
  state: OpenTypeFeaturesState,
  featureId: string
): OpenTypeFeaturesState {
  const tag = state.features.find((feature) => feature.id === featureId)?.tag
  return {
    ...state,
    features: state.features.filter((feature) => feature.id !== featureId),
    // Once its text has become rules, the feature would come back as raw text.
    // Text that is still exported as it is has rules of its own.
    ...(isRawFeatureTextClassified(state)
      ? {
          rawFeatureSnippets: state.rawFeatureSnippets?.filter(
            (snippet) => snippet.kind !== 'feature' || snippet.tag !== tag
          ),
        }
      : {}),
  }
}
