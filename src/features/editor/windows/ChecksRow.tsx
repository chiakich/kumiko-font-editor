import { useTranslation } from 'react-i18next'
import { useInsightSummary } from '@/features/editor/insight/useInsightSummary'
import { GlyphInsightCard } from '@/features/editor/rightPanel/components/GlyphInsightCard'
import { FoldedRow } from '@/features/editor/windows/FoldedRow'

export function ChecksRow() {
  const { t } = useTranslation()
  const { state } = useInsightSummary()
  return (
    <FoldedRow id="checks" label={t('editor.insight.title')} state={state}>
      <GlyphInsightCard />
    </FoldedRow>
  )
}
