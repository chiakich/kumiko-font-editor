import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toaster } from '@/components/ui/toaster'
import { CornerControls } from '@/features/common/corners/CornerControls'
import {
  changeCornerSettings,
  useCornerSettings,
} from '@/features/common/corners/cornerSettings'
import { describeCorners } from '@/features/common/corners/cornerMessages'
import {
  LEAST_RADIUS,
  readInnerRadius,
  readOffer,
} from '@/features/common/corners/cornerRounding'
import { roundGlyphs } from '@/features/common/corners/roundGlyphs'
import { useFontCorners } from '@/features/common/corners/fontCorners'
import { yieldToPage } from '@/lib/yieldToPage'
import { stepHistory } from '@/features/common/stepHistory'
import { useStore } from '@/store'

interface BatchRoundCornersCardProps {
  glyphIds: string[]
  onLoadGlyphs: (glyphIds: string[]) => Promise<void>
}

export function BatchRoundCornersCard({
  glyphIds,
  onLoadGlyphs,
}: BatchRoundCornersCardProps) {
  const { t } = useTranslation()
  const projectId = useStore((state) => state.projectId)
  const unitsPerEm = useStore((state) => state.fontData?.unitsPerEm) ?? 1000
  const activeMasterId = useStore((state) => state.activeMasterId)
  const applyOutlineEdits = useStore((state) => state.applyOutlineEdits)
  const fonts = useFontCorners()
  const settings = useCornerSettings(projectId)
  const [busy, setBusy] = useState<'round' | 'sharpen' | null>(null)
  const isBusyRef = useRef(false)
  const masterKey = activeMasterId ?? fonts?.keys().next().value ?? null
  const offer = readOffer(fonts, settings, masterKey, unitsPerEm)

  const remember = (radius: number) => {
    if (radius >= LEAST_RADIUS) {
      changeCornerSettings(projectId, { radius, masterKey })
    }
  }

  const run = async (command: 'round' | 'sharpen') => {
    if (isBusyRef.current) return
    isBusyRef.current = true
    setBusy(command)
    try {
      await onLoadGlyphs(glyphIds)
      await yieldToPage()
      const { fontData } = useStore.getState()
      if (!fontData) return
      const { counts, edits, failed } = await roundGlyphs(fontData, glyphIds, {
        masterId: activeMasterId,
        limit: offer.limit,
        radius: command === 'round' ? offer.radius : 0,
        roundsInner: offer.roundsInner,
        fonts,
      })
      if (useStore.getState().projectId !== projectId) return
      const changed = applyOutlineEdits(edits).length
      const missed = edits.length - changed
      toaster.create({
        type:
          missed + failed > 0 ? 'warning' : changed > 0 ? 'success' : 'info',
        title: t('corners.glyphCount', { count: changed }),
        description: [
          describeCorners(t, counts, { isSharp: command === 'sharpen' }),
          missed > 0 && t('corners.changedMeanwhile', { count: missed }),
          failed > 0 && t('corners.failedGlyphs', { count: failed }),
        ]
          .filter(Boolean)
          .join(' '),
        duration: 4200,
        closable: true,
      })
    } catch (error) {
      console.warn('Changing corners failed.', error)
      toaster.create({
        title: t('corners.failed'),
        type: 'error',
        duration: 4200,
        closable: true,
      })
    } finally {
      // Clicks made during the work arrive only now, and must find it busy.
      await yieldToPage()
      isBusyRef.current = false
      setBusy(null)
    }
  }

  return (
    <CornerControls
      scope={t('fontOverview.selection.selectedGlyphs', {
        count: glyphIds.length,
      })}
      radius={offer.radius}
      offer={offer}
      unitsPerEm={unitsPerEm}
      isMeasuring={fonts === null}
      innerRadius={readInnerRadius(offer.measure, offer.radius)}
      onStepHistory={(step) => {
        stepHistory(step)
        useStore.getState().refreshFilteredGlyphList()
      }}
      isDisabled={busy !== null}
      status={null}
      busy={busy}
      onShow={remember}
      onSettle={() => undefined}
      onSet={remember}
      onCancel={() => undefined}
      onRoundsInnerChange={(value) =>
        changeCornerSettings(projectId, { roundsInner: value })
      }
      onRound={() => void run('round')}
      onSharpen={() => void run('sharpen')}
    />
  )
}
