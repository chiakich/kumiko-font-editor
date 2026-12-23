import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toaster } from '@/components/ui/toaster'
import { getBatchLayer } from '@/font/designspaceLocation'
import { CornerControls } from '@/features/common/corners/CornerControls'
import {
  changeCornerSettings,
  useCornerSettings,
} from '@/features/common/corners/cornerSettings'
import {
  describeCorners,
  type CornerCounts,
} from '@/features/common/corners/cornerMessages'
import {
  LEAST_RADIUS,
  readOffer,
  readSourceCorners,
  roundSource,
  toOutlineEdit,
} from '@/features/common/corners/cornerRounding'
import { useFontCorners } from '@/features/common/corners/fontCorners'
import { yieldToPage } from '@/lib/yieldToPage'
import { useStore } from '@/store'
import type { OutlineEdit } from '@/store/types'

const SLICE_MS = 40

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
      const counts: CornerCounts = {
        corners: 0,
        joined: 0,
        tight: 0,
        skipped: 0,
        otherLayers: 0,
      }
      const edits: OutlineEdit[] = []
      let since = performance.now()
      for (const glyphId of new Set(glyphIds)) {
        const glyph = fontData?.glyphs[glyphId]
        const layer = getBatchLayer(glyph, activeMasterId)
        if (!glyph || !layer) continue
        const source = { glyph, layer, selection: null }
        const result = roundSource(
          source,
          readSourceCorners(source, offer.limit),
          {
            radius: command === 'round' ? offer.radius : 0,
            roundsInner: offer.roundsInner,
            fonts,
            outlineType: fontData?.settings?.outlineType,
          }
        )
        const edit = toOutlineEdit(result, glyph)
        counts.corners += result.edit.corners
        counts.joined += result.edit.joined
        counts.tight += result.edit.tight
        counts.skipped += result.edit.skipped
        if (edit) {
          counts.otherLayers += result.edit.otherLayers
          edits.push(edit)
        }
        if (performance.now() - since > SLICE_MS) {
          await yieldToPage()
          since = performance.now()
        }
      }
      if (useStore.getState().projectId !== projectId) return
      const changed = applyOutlineEdits(edits).length
      const missed = edits.length - changed
      toaster.create({
        type: missed > 0 ? 'warning' : changed > 0 ? 'success' : 'info',
        title: t('corners.glyphCount', { count: changed }),
        description: [
          describeCorners(t, counts, command === 'sharpen'),
          missed > 0 && t('corners.changedMeanwhile', { count: missed }),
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
      innerRadius={
        offer.measure?.outer && offer.measure.inner
          ? (offer.radius * offer.measure.inner) / offer.measure.outer
          : offer.radius
      }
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
