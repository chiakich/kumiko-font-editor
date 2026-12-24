import { classifyRawFeatureTextSource } from '@/lib/openTypeFeatures/classifyRawFeatureText'
import {
  listRepeatedFeatures,
  withoutFeatures,
  withoutLeftoverMarkClasses,
} from '@/lib/openTypeFeatures/repeatedFeatures'
import {
  RAW_FEATURE_TEXT_SOURCE_ID,
  setRawFeatureTextSource,
} from '@/lib/openTypeFeatures/featureSourceSections'
import {
  getRawFeatureText,
  isRawFeatureTextClassified,
  joinRawFeatureSnippets,
  splitRawFeatureTextIntoSnippets,
} from '@/lib/openTypeFeatures/rawFeatureSnippets'
import { stripComments } from '@/lib/openTypeFeatures/rawFeatureTextUtils'
import type {
  OpenTypeFeaturesState,
  RawFeatureSnippet,
} from '@/lib/openTypeFeatures/types'
import { sourceTextStillDescribes } from '@/lib/openTypeFeatures/ufoFeatureText'

const origin = 'manual-input' as const
const CLASS_DEFINITION = /@[\w.-]+\s*=[^;]*;/g

const describeRules = (state: OpenTypeFeaturesState) =>
  JSON.stringify([
    state.languagesystems,
    state.glyphClasses.map(({ id }) => id),
    state.markClasses.map(({ id }) => id),
    state.lookups.map(({ id, rules }) => [id, rules]),
    state.features.map(({ id }) => id),
    state.gdef,
  ])

const readText = (state: OpenTypeFeaturesState, text: string) =>
  classifyRawFeatureTextSource(
    setRawFeatureTextSource(state, text, { origin }),
    {
      origin,
    }
  )

const withoutText = (state: OpenTypeFeaturesState): OpenTypeFeaturesState => ({
  ...state,
  rawFeatureText: undefined,
  rawFeatureSnippets: undefined,
  sourceSections: state.sourceSections.filter(
    (section) => section.id !== RAW_FEATURE_TEXT_SOURCE_ID
  ),
})

// Reads only the added part: reading the old text again would undo edits made
// to its rules.
const readAdded = (
  state: OpenTypeFeaturesState,
  snippets: RawFeatureSnippet[]
) => {
  const known = new Set(state.rawFeatureSnippets?.map(({ text }) => text))
  const newText = joinRawFeatureSnippets(
    snippets.filter((snippet) => !known.has(snippet.text))
  )
  if (!newText) return null
  const base = withoutText(state)
  const all = readText(base, joinRawFeatureSnippets(snippets))
  // Rules can be compared with the ones the project has, code only as text.
  if (isRawFeatureTextClassified(all) && isRawFeatureTextClassified(state)) {
    return { newText, state: all }
  }
  // The project may use a class name of the known part for something else.
  const textWithPrefix = joinRawFeatureSnippets(
    snippets.filter(
      (snippet) => snippet.kind === 'prefix' || !known.has(snippet.text)
    )
  )
  const withPrefix = readText(base, textWithPrefix)
  return {
    newText,
    state: isRawFeatureTextClassified(withPrefix)
      ? withPrefix
      : readText(
          base,
          [
            ...(stripComments(textWithPrefix).match(CLASS_DEFINITION) ?? []),
            newText,
          ].join('\n')
        ),
  }
}

const listTags = (
  project: OpenTypeFeaturesState,
  merged: OpenTypeFeaturesState,
  isSame: boolean
) =>
  listRepeatedFeatures(project, merged)
    .filter((feature) => feature.isSame === isSame)
    .map(({ tag }) => tag)

// Features that the project has with other rules, so somebody has to say which
// ones to keep.
export const listConflictingFeatures = (
  state: OpenTypeFeaturesState,
  addedText: string
) => {
  const added = readAdded(state, splitRawFeatureTextIntoSnippets(addedText))
  return added ? listTags(state, added.state, false) : []
}

export type FeatureConflictChoice = 'file' | 'project' | 'both'

export const appendRawFeatureText = (
  project: OpenTypeFeaturesState,
  addedText: string,
  choice: FeatureConflictChoice = 'project'
): OpenTypeFeaturesState => {
  const allSnippets = splitRawFeatureTextIntoSnippets(addedText)
  const first = readAdded(project, allSnippets)
  if (!first) return project
  const isReadable = isRawFeatureTextClassified(first.state)
  const conflicting = listTags(project, first.state, false)
  const newFeatures = first.state.features.slice(project.features.length)
  const leftOut = new Set([
    ...listTags(project, first.state, true),
    // Read as exactly what the project has.
    ...project.features
      .map(({ tag }) => tag)
      .filter((tag) => isReadable && !newFeatures.some((f) => f.tag === tag)),
    ...(choice === 'project' ? conflicting : []),
  ])
  const state =
    choice === 'file' && conflicting.length > 0
      ? withoutLeftoverMarkClasses(
          withoutFeatures(project, new Set(conflicting)),
          project
        )
      : project
  const reread =
    leftOut.size > 0 || state !== project
      ? readAdded(
          state,
          allSnippets.filter(({ tag }) => !tag || !leftOut.has(tag))
        )
      : first
  const added = reread && {
    ...reread,
    state: withoutLeftoverMarkClasses(reread.state, first.state),
  }
  if (
    !added ||
    // A block that was left out defined something the others use.
    (isReadable && !isRawFeatureTextClassified(added.state)) ||
    (isRawFeatureTextClassified(added.state) &&
      describeRules(added.state) === describeRules(project))
  ) {
    return project
  }

  const existing = getRawFeatureText(state)?.trimEnd()
  const isClassified = isRawFeatureTextClassified(state)
  if (
    existing &&
    isClassified &&
    (conflicting.length > 0 || !sourceTextStillDescribes(state, existing))
  ) {
    return added.state
  }
  const joined = withoutLeftoverMarkClasses(
    readText(
      state,
      existing ? `${existing}\n\n${added.newText}` : added.newText
    ),
    first.state
  )
  // Code that cannot be read must not turn the rules back into code.
  return isClassified && !isRawFeatureTextClassified(joined)
    ? added.state
    : joined
}
