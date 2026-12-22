import { describe, expect, it } from 'vitest'
import en from '@/i18n/locales/en.json'
import zh from '@/i18n/locales/zh-TW.json'
import {
  FEATURE_GROUPS,
  getFeatureGroup,
  groupByFeature,
  REGISTERED_FEATURE_TAGS,
} from '@/lib/openTypeFeatures'

describe('feature catalog', () => {
  it.each([
    ['en', en],
    ['zh-TW', zh],
  ])('names every feature and group in %s', (_, { featureNames }) => {
    expect(Object.keys(featureNames.tags).sort()).toEqual(
      [...REGISTERED_FEATURE_TAGS].sort()
    )
    expect(Object.keys(featureNames.groups).sort()).toEqual(
      [...FEATURE_GROUPS].sort()
    )
  })

  it('groups features by purpose and keeps unknown ones', () => {
    const tags = [
      'zzzz',
      'kern',
      'ss02',
      'liga',
      'ss01',
      'vert',
      'salt',
      'ss00',
    ]
    expect(groupByFeature(tags, (tag) => tag)).toEqual([
      { group: 'vertical', items: ['vert'] },
      { group: 'alternates', items: ['salt', 'ss01', 'ss02'] },
      { group: 'ligatures', items: ['liga'] },
      { group: 'spacing', items: ['kern'] },
      { group: 'other', items: ['ss00', 'zzzz'] },
    ])
    expect(getFeatureGroup('cv99')).toBe('alternates')
  })
})
