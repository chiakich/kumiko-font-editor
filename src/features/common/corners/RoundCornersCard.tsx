import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { GlyphData } from '@/domain'
import { CornerControls } from '@/features/common/corners/CornerControls'
import { describeCorners } from '@/features/common/corners/cornerMessages'
import { readInnerRadius } from '@/features/common/corners/cornerRounding'
import { useCornerRounding } from '@/features/common/corners/useCornerRounding'
import type { CurveSelection } from '@/lib/curves/editGlyphCurves'
import { stepHistory } from '@/features/common/stepHistory'
import { useStore } from '@/store'

const isPreviewShown = () => useStore.getState().outlinePreview !== null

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
  const { corners, offer, outcome, radius, isPending, settle } = model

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

  const { outer = 0, inner = 0 } = corners ?? {}
  // Picked inner corners need no switch.
  const canLeaveInner = inner > 0 && (outer > 0 || !corners?.isSelection)
  const count = canLeaveInner && !offer.roundsInner ? outer : outer + inner

  return (
    <div ref={cardRef}>
      <CornerControls
        scope={
          outer + inner === 0
            ? t('corners.countNone')
            : t(
                corners?.isSelection
                  ? 'corners.countSelection'
                  : selection.lockedPathIds?.size
                    ? 'corners.countUnlocked'
                    : 'corners.countGlyph',
                { count }
              )
        }
        radius={radius}
        offer={offer}
        unitsPerEm={unitsPerEm}
        isMeasuring={model.fonts === null}
        innerRadius={
          canLeaveInner ? readInnerRadius(offer.measure, radius) : null
        }
        onStepHistory={stepHistory}
        isDisabled={isReadOnly || outer + inner === 0}
        status={
          outcome &&
          describeCorners(t, outcome.edit, {
            isSharp: outcome.isSharp,
            isPreview: isPending,
          })
        }
        onShow={model.show}
        isShown={isPreviewShown}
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
