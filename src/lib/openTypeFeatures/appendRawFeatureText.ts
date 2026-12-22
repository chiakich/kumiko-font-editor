import { classifyRawFeatureTextSource } from '@/lib/openTypeFeatures/classifyRawFeatureText'
import {
  RAW_FEATURE_TEXT_SOURCE_ID,
  setRawFeatureTextSource,
} from '@/lib/openTypeFeatures/featureSourceSections'
import {
  getRawFeatureText,
  isRawFeatureTextClassified,
} from '@/lib/openTypeFeatures/rawFeatureSnippets'
import type { OpenTypeFeaturesState } from '@/lib/openTypeFeatures/types'
import { sourceTextStillDescribes } from '@/lib/openTypeFeatures/ufoFeatureText'

const origin = 'manual-input' as const

const readText = (state: OpenTypeFeaturesState, text: string) =>
  classifyRawFeatureTextSource(
    setRawFeatureTextSource(state, text, { origin }),
    {
      origin,
    }
  )

export const appendRawFeatureText = (
  state: OpenTypeFeaturesState,
  text: string
): OpenTypeFeaturesState => {
  const existing = getRawFeatureText(state)?.trimEnd()
  const joined = existing ? `${existing}\n\n${text}` : text
  if (!existing || !isRawFeatureTextClassified(state)) {
    return readText(state, joined)
  }
  if (sourceTextStillDescribes(state, existing)) {
    const next = readText(state, joined)
    if (isRawFeatureTextClassified(next)) {
      return next
    }
  }
  // Reading the old text again would undo edits made to its rules, and text
  // that cannot be read would turn all of them back into text.
  return readText(
    {
      ...state,
      rawFeatureText: undefined,
      rawFeatureSnippets: undefined,
      sourceSections: state.sourceSections.filter(
        (section) => section.id !== RAW_FEATURE_TEXT_SOURCE_ID
      ),
    },
    text
  )
}
