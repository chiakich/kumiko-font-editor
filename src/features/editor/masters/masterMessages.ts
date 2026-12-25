import type { TFunction } from 'i18next'
import type { GlyphData } from '@/domain'
import type { GlyphCompatibilityIssue } from '@/font/glyphCompatibility'
import type { InterpolationModelError } from '@/font/glyphInterpolation'
import type { MasterChange } from '@/lib/masters/repairMasters'

const MAX_NAMES = 3

const nameOf = (glyph: GlyphData | null | undefined, layerId: string) =>
  glyph?.layers?.[layerId]?.name || layerId

export const listLayerNames = (
  t: TFunction,
  glyph: GlyphData | null | undefined,
  layerIds: string[]
) =>
  layerIds.length > MAX_NAMES
    ? t('masters.manyNames', { count: layerIds.length })
    : layerIds
        .map((layerId) => nameOf(glyph, layerId))
        .join(t('masters.separator'))

export const describeMasterChange = (
  t: TFunction,
  glyph: GlyphData,
  { layerId, hasNewOrder, ...counts }: MasterChange
) => {
  const parts = [
    hasNewOrder && t('masters.change.order'),
    ...(['starts', 'directions', 'added', 'curved', 'copied'] as const).map(
      (key) =>
        counts[key] > 0 && t(`masters.change.${key}`, { count: counts[key] })
    ),
  ]
  return t('masters.changeOf', {
    layer: nameOf(glyph, layerId),
    changes: parts.filter(Boolean).join(t('masters.separator')),
  })
}

export const describeCompatibilityIssue = (
  t: TFunction,
  glyph: GlyphData | null | undefined,
  issue: GlyphCompatibilityIssue
) =>
  t(`masters.issue.${issue.code}`, {
    layer: nameOf(glyph, issue.layerId ?? ''),
    base: nameOf(glyph, issue.baseLayerId ?? ''),
    path: (issue.pathIndex ?? 0) + 1,
    node: (issue.nodeIndex ?? 0) + 1,
    component: (issue.componentIndex ?? 0) + 1,
    anchor: issue.anchorName,
    found: issue.found,
    expected: issue.expected,
  })

export const describeModelError = (
  t: TFunction,
  error: InterpolationModelError
) =>
  'kind' in error
    ? t(`masters.problem.${error.kind}`, { ...error })
    : error.message
