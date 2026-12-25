import type { GlyphData, GlyphLayerData, PathData } from '@/domain'
import { hashString } from '@/lib/hash'

export const REVIEW_KEY = 'com.kumiko.needsReview'

// The outlines that the assistant saved, by layer, to notice later changes.
const reviewedLayersOf = ({
  customData,
}: Pick<GlyphData, 'customData'>): Record<string, string> => {
  const layers = customData?.[REVIEW_KEY]
  return layers && typeof layers === 'object'
    ? (layers as Record<string, string>)
    : {}
}

export const needsReview = (glyph: Pick<GlyphData, 'customData'>) =>
  glyph.customData?.[REVIEW_KEY] !== undefined

const hashOutlines = (paths: PathData[], width: number) =>
  hashString(
    JSON.stringify([
      width,
      paths.map(({ closed, nodes }) => [
        closed,
        nodes.map((node) => [
          node.x,
          node.y,
          node.kind === 'oncurve' ? (node.segmentType ?? null) : node.kind,
        ]),
      ]),
    ])
  )

export const isUnchangedSinceDraft = (
  glyph: Pick<GlyphData, 'customData'>,
  { id, paths, metrics, componentRefs }: GlyphLayerData
) =>
  componentRefs.length === 0 &&
  reviewedLayersOf(glyph)[id] === hashOutlines(paths, metrics.width)

export const withReviewMark = (
  glyph: Pick<GlyphData, 'customData'>,
  { id, paths, metrics }: GlyphLayerData
): GlyphData['customData'] => ({
  ...glyph.customData,
  [REVIEW_KEY]: {
    ...reviewedLayersOf(glyph),
    [id]: hashOutlines(paths, metrics.width),
  },
})

export const withoutReviewMark = ({
  customData,
}: Pick<GlyphData, 'customData'>): GlyphData['customData'] => {
  const rest = { ...customData }
  delete rest[REVIEW_KEY]
  return Object.keys(rest).length > 0 ? rest : undefined
}
