import {
  getDistanceToGuideline,
  getGuidelineVectors,
  type GuidelinePlace,
} from '@/domain'

export interface GuideArea {
  xMin: number
  yMin: number
  xMax: number
  yMax: number
}

// The middle of what is visible of the glyph, beside guides that are there.
export const findNewGuidePlace = ({
  angle,
  body,
  view,
  guides,
  gap,
}: {
  angle: number
  body: GuideArea
  view: GuideArea
  guides: GuidelinePlace[]
  gap: number
}): GuidelinePlace => {
  const shared = {
    xMin: Math.max(body.xMin, view.xMin),
    yMin: Math.max(body.yMin, view.yMin),
    xMax: Math.min(body.xMax, view.xMax),
    yMax: Math.min(body.yMax, view.yMax),
  }
  const isVisible = shared.xMin < shared.xMax && shared.yMin < shared.yMax
  const area = isVisible ? shared : view
  const { across } = getGuidelineVectors(angle)
  const step = Math.max(1, Math.round(gap))
  const placeAt = (offset: number) => ({
    x: Math.round((area.xMin + area.xMax) / 2 + across.x * offset),
    y: Math.round((area.yMin + area.yMax) / 2 + across.y * offset),
    angle,
  })
  const isFree = (place: GuidelinePlace) =>
    guides.every(
      (guide) =>
        (guide.angle - angle) % 180 !== 0 ||
        Math.abs(getDistanceToGuideline(place, guide)) >= 0.5
    )
  // One more place than there are guides, so one of them is free.
  const offsets = Array.from(
    { length: guides.length + 1 },
    (_, index) => Math.ceil(index / 2) * (index % 2 ? step : -step)
  )
  return offsets.map(placeAt).find(isFree) ?? placeAt(0)
}
