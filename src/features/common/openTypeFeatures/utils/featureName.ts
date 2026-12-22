import type { TFunction } from 'i18next'
import { getNumberedAlternate } from '@/lib/openTypeFeatures'

// Falls back to the tag itself for features outside the registry.
export const getFeatureName = (t: TFunction, tag: string): string => {
  const numbered = getNumberedAlternate(tag)
  if (numbered) {
    return t(
      numbered.kind === 'ss'
        ? 'featureNames.stylisticSet'
        : 'featureNames.characterVariant',
      { number: numbered.number }
    )
  }
  return t(`featureNames.tags.${tag}`, { defaultValue: tag })
}
