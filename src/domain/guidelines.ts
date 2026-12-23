import type { GlyphGuideline } from '@/domain/types'

// "font" guides belong to a master and show in all its glyphs.
export type GuidelineScope = 'glyph' | 'font'

export interface GuidelineRef {
  scope: GuidelineScope
  id: string
  // The layer or master that has it. Ids like g0 are in many of them.
  ownerId?: string
}

export type GuidelinePlace = Pick<GlyphGuideline, 'x' | 'y' | 'angle'>
export type GuidelineDirection = 'horizontal' | 'vertical' | 'angled'

export const isSameGuideline = (
  left: GuidelineRef | null | undefined,
  right: GuidelineRef | null | undefined
) =>
  Boolean(
    left &&
    right &&
    left.id === right.id &&
    left.scope === right.scope &&
    (!left.ownerId || !right.ownerId || left.ownerId === right.ownerId)
  )

export const getGuidelineDirection = (angle: number): GuidelineDirection =>
  angle % 180 === 0 ? 'horizontal' : angle % 90 === 0 ? 'vertical' : 'angled'

// Unit vectors along and across the guide.
export const getGuidelineVectors = (angle: number) => {
  const direction = getGuidelineDirection(angle)
  const radians = (angle * Math.PI) / 180
  const along =
    direction === 'horizontal'
      ? { x: 1, y: 0 }
      : direction === 'vertical'
        ? { x: 0, y: 1 }
        : { x: Math.cos(radians), y: Math.sin(radians) }
  return { along, across: { x: -along.y, y: along.x } }
}

export const getDistanceToGuideline = (
  point: { x: number; y: number },
  guide: GuidelinePlace
) => {
  const { across } = getGuidelineVectors(guide.angle)
  return (point.x - guide.x) * across.x + (point.y - guide.y) * across.y
}
