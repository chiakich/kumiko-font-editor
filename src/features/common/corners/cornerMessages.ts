import type { TFunction } from 'i18next'
import type { GlyphCornerEdit } from '@/lib/corners/editGlyphCorners'

export type CornerCounts = Pick<
  GlyphCornerEdit,
  'corners' | 'joined' | 'tight' | 'skipped' | 'otherLayers'
>

export const describeCorners = (
  t: TFunction,
  { corners, joined, tight, skipped, otherLayers }: CornerCounts,
  { isSharp, isPreview = false }: { isSharp: boolean; isPreview?: boolean }
) =>
  [
    corners > 0 &&
      t(
        isPreview
          ? isSharp
            ? 'corners.willSharpen'
            : 'corners.willRound'
          : isSharp
            ? 'corners.sharpened'
            : 'corners.rounded',
        { count: corners }
      ),
    corners === 0 &&
      skipped === 0 &&
      t(isSharp ? 'corners.nothingToSharpen' : 'corners.nothingToRound'),
    joined > 0 && t('corners.joined', { count: joined }),
    tight > 0 && t('corners.tight', { count: tight }),
    skipped > 0 && t('corners.skipped', { count: skipped }),
    corners > 0 &&
      otherLayers > 0 &&
      t('corners.otherLayers', { count: otherLayers }),
  ]
    .filter(Boolean)
    .join(' ')
