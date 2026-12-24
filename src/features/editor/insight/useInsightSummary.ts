import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useQualityDismissals } from '@/features/common/qualityCheck/hooks/useQualityDismissals'
import { useGlyphInsight } from '@/features/editor/insight/glyphInsight'
import { useOutlineFaults } from '@/features/editor/outlineMarks/useShownFaults'
import type { RowState } from '@/features/editor/windows/FoldedRow'
import { isEmptyGlyphToEdit } from '@/lib/glyph/glyphBlankness'
import { withoutDismissed } from '@/lib/qualityCheck/qualityDismissals'
import { RADAR_SUSPECT_SCORE } from '@/lib/qualityCheck/qualityRadar'
import { buildRadarAdvice } from '@/lib/qualityCheck/radarAdvice'
import { useStore } from '@/store'

export const useInsightSummary = () => {
  const { t } = useTranslation()
  const insight = useGlyphInsight()
  const glyphId = useStore((state) => state.selectedGlyphId)
  const isEmpty = useStore((state) => {
    const glyph = glyphId ? state.fontData?.glyphs[glyphId] : null
    return Boolean(glyph && isEmptyGlyphToEdit(glyph))
  })
  const outline = useOutlineFaults(glyphId)
  const dismissals = useQualityDismissals()
  const dismissed = insight.evaluation
    ? dismissals[insight.evaluation.glyphId]
    : undefined
  const evaluation = useMemo(
    () => insight.evaluation && withoutDismissed(insight.evaluation, dismissed),
    [dismissed, insight.evaluation]
  )
  const advices = useMemo(
    () => evaluation?.reasons.map(buildRadarAdvice) ?? [],
    [evaluation]
  )
  // Same cut as the list of suspects, so that both agree.
  const isSuspect = (evaluation?.score ?? 0) >= RADAR_SUSPECT_SCORE

  const getState = (): RowState => {
    if (outline.shown.length > 0) {
      return {
        text: t('editor.insight.faults', { count: outline.shown.length }),
        tone: 'danger',
      }
    }
    if (isEmpty) return { text: t('editor.insight.empty') }
    if (insight.status === 'analyzing') {
      return { text: t('editor.insight.analyzingShort') }
    }
    if (isSuspect) {
      return {
        text: t('editor.insight.suggestions', { count: advices.length }),
        tone: 'warning',
      }
    }
    // Without others to compare with, only the outlines were looked at.
    return insight.status === 'ready' && evaluation
      ? { text: t('editor.insight.good'), tone: 'good' }
      : { text: t('editor.insight.goodOutlines') }
  }

  return {
    insight,
    glyphId,
    outline,
    dismissals,
    dismissed,
    evaluation,
    advices,
    isSuspect,
    state: getState(),
  }
}
