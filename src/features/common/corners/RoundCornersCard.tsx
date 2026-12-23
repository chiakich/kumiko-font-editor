import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { GlyphData } from '@/domain'
import { CornerControls } from '@/features/common/corners/CornerControls'
import { describeCorners } from '@/features/common/corners/cornerMessages'
import { readInnerRadius } from '@/features/common/corners/cornerRounding'
import { useCornerRounding } from '@/features/common/corners/useCornerRounding'
import type { CurveSelection } from '@/lib/curves/editGlyphCurves'
import { useStore } from '@/store'

interface RoundCornersCardProps {
  glyph: GlyphData
  selection: CurveSelection
  isReadOnly: boolean
}

export function RoundCornersCard({
  glyph,
  selection,
  isReadOnly,
}: RoundCornersCardProps) {
  const { t } = useTranslation()
  const unitsPerEm = useStore((state) => state.fontData?.unitsPerEm) ?? 1000
  const cardRef = useRef<HTMLDivElement>(null)
  const model = useCornerRounding(glyph, selection, isReadOnly)
  const { corners, layer, offer, outcome, radius, isPending, settle } = model

  // The canvas reads the outline before the field loses the focus.
  useEffect(() => {
    if (!isPending) return
    const settleOutside = ({ target }: PointerEvent) => {
      if (target instanceof Node && !cardRef.current?.contains(target)) {
        settle()
      }
    }
    document.addEventListener('pointerdown', settleOutside, true)
    return () =>
      document.removeEventListener('pointerdown', settleOutside, true)
  }, [isPending, settle])

  const outer = corners?.outer ?? 0
  const inner = corners?.inner ?? 0
  const hasBoth = outer > 0 && inner > 0
  const count = hasBoth && !offer.roundsInner ? outer : outer + inner

  return (
    <div ref={cardRef}>
      <CornerControls
        scope={
          count === 0
            ? t('corners.countNone')
            : t(
                corners?.isSelection
                  ? 'corners.countSelection'
                  : 'corners.countGlyph',
                { count }
              )
        }
        radius={radius}
        offer={offer}
        unitsPerEm={unitsPerEm}
        isMeasuring={model.fonts === null}
        innerRadius={
          hasBoth && layer ? readInnerRadius(model.fonts, layer, radius) : null
        }
        isDisabled={isReadOnly || count === 0}
        status={outcome && describeCorners(t, outcome.edit, outcome.isSharp)}
        onShow={model.show}
        onSettle={settle}
        onSet={model.set}
        onCancel={model.cancel}
        onRoundsInnerChange={model.setRoundsInner}
        onRound={() => model.set(radius)}
        onSharpen={model.sharpen}
      />
    </div>
  )
}
