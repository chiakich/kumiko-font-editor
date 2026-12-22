import type {
  ContextualRule,
  GlyphSelector,
  LookupRecord,
  OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures'
import {
  getNestedLookupReferences,
  isSameSelector,
} from '@/lib/openTypeFeatures/ruleReferences'
import { uniqueId } from '@/features/common/openTypeFeatures/utils/featureAuthoring'
import { updateLookupRule } from '@/features/common/openTypeFeatures/utils/ruleEditorState'

type ContextInput = ContextualRule['input'][number]

const getHelpers = (state: OpenTypeFeaturesState, input: ContextInput) =>
  (input.lookupIds ?? []).map((lookupId) =>
    state.lookups.find((lookup) => lookup.id === lookupId)
  )

// A contextual rule replaces through other lookups. Those that turn each member
// of a class into its own form cannot be shown as one replacement.
export const canEditContextInput = (
  state: OpenTypeFeaturesState,
  rule: ContextualRule,
  input: ContextInput
) =>
  rule.kind === 'contextualSubstitution' &&
  getHelpers(state, input).every(
    (helper) =>
      helper?.lookupType === 'singleSubst' &&
      (input.selector.kind === 'glyph' ||
        (helper.rules.length === 1 &&
          helper.rules[0]?.kind === 'singleSubstitution' &&
          isSameSelector(helper.rules[0].target, input.selector)))
  )

// Known even while the glyph to replace is still to be chosen.
export const getHelperReplacement = (
  state: OpenTypeFeaturesState,
  input: ContextInput
) => {
  const helpers = getHelpers(state, input)
  const rule = helpers.length === 1 ? helpers[0]?.rules[0] : undefined
  return rule?.kind === 'singleSubstitution' &&
    isSameSelector(rule.target, input.selector)
    ? rule.replacement
    : null
}

const isOnlyUsedOnce = (state: OpenTypeFeaturesState, lookupId: string) =>
  [
    ...state.features.flatMap((feature) =>
      feature.entries.flatMap((entry) => entry.lookupIds)
    ),
    ...state.lookups.flatMap((lookup) =>
      lookup.rules.flatMap(getNestedLookupReferences)
    ),
  ].filter((id) => id === lookupId).length === 1

export const setContextInput = (
  state: OpenTypeFeaturesState,
  lookupId: string,
  rule: ContextualRule,
  inputIndex: number,
  selector: GlyphSelector,
  replacement: string | null
): OpenTypeFeaturesState => {
  const input = rule.input[inputIndex]
  if (!input) {
    return state
  }
  const withInput = (
    current: OpenTypeFeaturesState,
    lookupIds: string[] | undefined
  ) =>
    updateLookupRule(current, lookupId, {
      ...rule,
      input: rule.input.with(inputIndex, { ...input, selector, lookupIds }),
    })
  // An imported lookup may already have its own answer for the new glyph.
  const isCovered =
    !isSameSelector(selector, input.selector) &&
    getHelpers(state, input).some((helper) =>
      helper?.rules.some(
        (item) =>
          item.kind === 'singleSubstitution' &&
          isSameSelector(item.target, selector)
      )
    )
  if (!replacement || isCovered) {
    return withInput(state, input.lookupIds)
  }

  const helpers = getHelpers(state, input)
  const [helper] = helpers
  const reused =
    helpers.length === 1 &&
    helper?.rules.length === 1 &&
    isOnlyUsedOnce(state, helper.id)
      ? helper
      : null
  const helperId =
    reused?.id ??
    uniqueId(
      `${lookupId}_context`,
      new Set(state.lookups.map((lookup) => lookup.id))
    )
  const nextHelper: LookupRecord = {
    ...(reused ?? {
      name: helperId,
      table: 'GSUB',
      lookupType: 'singleSubst',
      lookupFlag: {},
      editable: true,
      origin: 'manual',
    }),
    id: helperId,
    rules: [
      {
        id: reused?.rules[0]?.id ?? `${helperId}_rule`,
        kind: 'singleSubstitution',
        target: selector,
        replacement,
        meta: { origin: 'manual', userOverridden: true, dirty: true },
      },
    ],
  }
  return withInput(
    {
      ...state,
      lookups: reused
        ? state.lookups.map((lookup) =>
            lookup.id === helperId ? nextHelper : lookup
          )
        : [...state.lookups, nextHelper],
    },
    [helperId]
  )
}
