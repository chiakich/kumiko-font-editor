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
  // Out of view, the glyph is still where the guide belongs.
  const middle = (min: number, max: number, from: number, to: number) => {
    const [start, end] = [Math.max(min, from), Math.min(max, to)]
    return start < end ? (start + end) / 2 : (min + max) / 2
  }
  const centre = {
    x: middle(body.xMin, body.xMax, view.xMin, view.xMax),
    y: middle(body.yMin, body.yMax, view.yMin, view.yMax),
  }
  const { across } = getGuidelineVectors(angle)
  const step = Math.max(1, Math.round(gap))
  const placeAt = (offset: number) => ({
    x: Math.round(centre.x + across.x * offset),
    y: Math.round(centre.y + across.y * offset),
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
