import {
  classifyRawFeatureTextSource,
  RAW_CLASSIFIER_VERSION,
} from '@/lib/openTypeFeatures/classifyRawFeatureText'
import { createEmptyOpenTypeFeaturesState } from '@/lib/openTypeFeatures/defaults'
import {
  RAW_FEATURE_TEXT_SOURCE_ID,
  readRawFeatureVerbatimText,
} from '@/lib/openTypeFeatures/featureSourceSections'
import { generateFea } from '@/lib/openTypeFeatures/generateFea'
import {
  isRawFeatureTextClassified,
  normalizeRawFeatureSnippets,
  splitRawFeatureTextIntoSnippets,
} from '@/lib/openTypeFeatures/rawFeatureSnippets'
import type {
  LookupRecord,
  OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures/types'

const isSame = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right)

const rulesOf = (lookups: LookupRecord[]) =>
  lookups.flatMap(({ rules }) =>
    rules.map((rule) => ({
      ...rule,
      id: '',
      meta: { ...rule.meta, startsSubtable: undefined },
    }))
  )

// True while the project still holds exactly what the first classifier made of
// the text, which may be less than the text says.
const isUntouched = (
  state: OpenTypeFeaturesState,
  fresh: OpenTypeFeaturesState,
  refIds: ReadonlySet<string>
) => {
  const kept = [
    ...state.lookups,
    ...state.features,
    ...state.glyphClasses,
    ...state.markClasses,
    ...state.languagesystems,
  ]
  const keptIds = new Set([...kept.map(({ id }) => id), 'gdef'])
  const freshClasses = new Set(
    [...fresh.glyphClasses, ...fresh.markClasses].map((item) =>
      JSON.stringify(item)
    )
  )
  return (
    [...refIds].every((id) => keptIds.has(id)) &&
    (!refIds.has('gdef') || isSame(state.gdef, fresh.gdef)) &&
    [...state.glyphClasses, ...state.markClasses]
      .filter(({ id }) => refIds.has(id))
      .every((item) => freshClasses.has(JSON.stringify(item))) &&
    state.lookups
      .filter(({ id }) => refIds.has(id))
      .every((lookup) => {
        const same = fresh.lookups.find(({ id }) => id === lookup.id)
        // Rules of several languages used to share one lookup.
        const parts = fresh.lookups.filter(
          ({ id }) =>
            id === lookup.id ||
            (id.startsWith(`${lookup.id}_`) &&
              /^\d+$/.test(id.slice(lookup.id.length + 1)))
        )
        return isSame(lookup, same) || isSame(rulesOf([lookup]), rulesOf(parts))
      }) &&
    state.features
      .filter(({ id }) => refIds.has(id))
      .every((feature) => {
        const same = fresh.features.find(({ id }) => id === feature.id)
        const lookupIds = new Set(
          same?.entries.flatMap((entry) => entry.lookupIds)
        )
        return (
          (isSame(feature.entries, same?.entries) ||
            (feature.entries.length === 1 &&
              feature.entries[0].lookupIds.every((id) => lookupIds.has(id)))) &&
          isSame(feature.featureParams, same?.featureParams)
        )
      })
  )
}

const listRecords = (state: OpenTypeFeaturesState) => [
  ...state.lookups,
  ...state.features,
  ...state.glyphClasses,
  ...state.markClasses,
]

// Lookups apply in this order, and reading the text again puts its own last.
const restoreOrder = (
  lookups: LookupRecord[],
  before: LookupRecord[],
  refIds: ReadonlySet<string>
) => {
  const start = before.findIndex(({ id }) => refIds.has(id))
  if (start < 0) return lookups
  const own = before.filter(({ id }) => !refIds.has(id))
  const ownIds = new Set(own.map(({ id }) => id))
  return [
    ...before.slice(0, start),
    ...lookups.filter(({ id }) => !ownIds.has(id)),
    ...own.slice(start),
  ]
}

// Whether something made by hand uses a record that the text no longer gives.
const losesUsedRecord = (
  state: OpenTypeFeaturesState,
  next: OpenTypeFeaturesState,
  refIds: ReadonlySet<string>
) => {
  const nextIds = new Set(listRecords(next).map(({ id }) => id))
  const otherRecords = JSON.stringify(
    listRecords(state).filter(({ id }) => !refIds.has(id))
  )
  return [...refIds].some(
    (id) => !nextIds.has(id) && otherRecords.includes(JSON.stringify(id))
  )
}

const upgrade = (state: OpenTypeFeaturesState): OpenTypeFeaturesState => {
  const section = state.sourceSections?.find(
    ({ id }) => id === RAW_FEATURE_TEXT_SOURCE_ID
  )
  if (!section || section.meta?.classifierVersion === RAW_CLASSIFIER_VERSION) {
    return state
  }
  if (!isRawFeatureTextClassified(state)) {
    const holdsOnlyText =
      listRecords(state).length === 0 &&
      !state.gdef &&
      !state.rawFeatureSnippets?.some(({ disabled }) => disabled)
    return holdsOnlyText ? classifyRawFeatureTextSource(state) : state
  }
  const asItIs: OpenTypeFeaturesState = {
    ...state,
    sourceSections: state.sourceSections.map((item) =>
      item === section
        ? {
            ...item,
            meta: { ...item.meta, classifierVersion: RAW_CLASSIFIER_VERSION },
          }
        : item
    ),
  }
  const snippets = state.rawFeatureSnippets?.map((snippet) => ({
    ...snippet,
    disabled: false,
  }))
  const version = Number(section.meta?.classifierVersion ?? 1)
  const onlyText: OpenTypeFeaturesState = {
    ...createEmptyOpenTypeFeaturesState(),
    rawFeatureSnippets: snippets,
    sourceSections: [{ ...section, recordRefs: [] }],
  }
  const fresh = classifyRawFeatureTextSource(onlyText, { asVersion: version })
  // What versions before 3 left out is not known here.
  if (
    version >= 3 &&
    isSame(
      listRecords(fresh),
      listRecords(classifyRawFeatureTextSource(onlyText))
    )
  ) {
    return asItIs
  }
  const refIds = new Set(section.recordRefs.map(({ id }) => id))
  if (
    !isRawFeatureTextClassified(fresh) ||
    !isUntouched(state, fresh, refIds)
  ) {
    return asItIs
  }
  const next = classifyRawFeatureTextSource({
    ...state,
    rawFeatureSnippets: snippets,
  })
  if (losesUsedRecord(state, next, refIds)) return asItIs
  // A feature switched off before the text was read again is only in a snippet.
  const inactiveTags = new Set(
    [
      ...state.features.filter(({ isActive }) => !isActive),
      ...(state.rawFeatureSnippets ?? []).filter(({ disabled }) => disabled),
    ].map(({ tag }) => tag)
  )
  return {
    ...next,
    lookups: restoreOrder(next.lookups, state.lookups, refIds),
    rawFeatureSnippets: state.rawFeatureSnippets,
    features: next.features.map((feature) =>
      inactiveTags.has(feature.tag) ? { ...feature, isActive: false } : feature
    ),
  }
}

// Features in comments used to be cut out as live ones. What was edited since is
// left alone, as nobody knows whether they are wanted by now.
const dropCommentedFeatures = (
  state: OpenTypeFeaturesState
): OpenTypeFeaturesState => {
  const text = readRawFeatureVerbatimText(state)
  if (!text || !/[#"]/.test(text)) return state
  const cut = splitRawFeatureTextIntoSnippets(text)
  const oldCut = splitRawFeatureTextIntoSnippets(text, text)
  if (isSame(cut, oldCut)) return state
  const section = state.sourceSections.find(
    ({ id }) => id === RAW_FEATURE_TEXT_SOURCE_ID
  )!
  const [now, before] = [cut, oldCut].map((rawFeatureSnippets) =>
    classifyRawFeatureTextSource({
      ...createEmptyOpenTypeFeaturesState(),
      rawFeatureSnippets,
      sourceSections: [{ ...section, recordRefs: [] }],
    })
  )
  const textBefore = generateFea(before).text
  const refIds = new Set(section.recordRefs.map(({ id }) => id))
  if (
    generateFea(now).text === textBefore ||
    generateFea(state).text !== textBefore ||
    !isUntouched(state, before, refIds)
  ) {
    return state
  }
  const next = classifyRawFeatureTextSource({
    ...state,
    rawFeatureSnippets: cut,
  })
  return losesUsedRecord(state, next, refIds) ? state : next
}

const upgraded = new WeakMap<OpenTypeFeaturesState, OpenTypeFeaturesState>()

// Projects saved before the classifier read whole feature blocks lack rules
// their text has. Rules that were edited since are left alone.
export const upgradeRawFeatureRules = (
  state: OpenTypeFeaturesState
): OpenTypeFeaturesState => {
  const known = upgraded.get(state)
  if (known) return known
  const next = dropCommentedFeatures(
    upgrade(normalizeRawFeatureSnippets(state))
  )
  upgraded.set(state, next)
  return next
}
