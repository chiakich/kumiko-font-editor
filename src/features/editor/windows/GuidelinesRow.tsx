import { useTranslation } from 'react-i18next'
import type { GlyphLayerData } from '@/domain'
import { GuidelinesCard } from '@/features/editor/rightPanel/components/GuidelinesCard'
import { FoldedRow, type RowState } from '@/features/editor/windows/FoldedRow'
import { findSourceIdAtLocation } from '@/font/designspaceLocation'
import { findGuidelineSource } from '@/font/fontGuidelines'
import { useStore } from '@/store'

const useGuidelineState = (layer: GlyphLayerData | null): RowState => {
  const { t } = useTranslation()
  const isShown = useStore((state) => state.showGuidelines)
  const ofFont = useStore((state) =>
    state.fontData
      ? (findGuidelineSource(
          state.fontData,
          layer ?? null,
          findSourceIdAtLocation(
            state.fontData,
            state.editLocation,
            state.activeMasterId
          )
        )?.guidelines?.length ?? 0)
      : 0
  )
  const count = ofFont + (layer?.guidelines?.length ?? 0)
  if (count === 0) return { text: t('editor.windows.none') }
  return {
    text: isShown
      ? t('editor.windows.guidelines', { count })
      : t('editor.windows.hidden'),
  }
}

export function GuidelinesRow({
  glyphId,
  layer,
  isReadOnly,
}: {
  glyphId: string
  layer: GlyphLayerData | null
  isReadOnly: boolean
}) {
  const { t } = useTranslation()
  return (
    <FoldedRow
      id="guidelines"
      label={t('editor.guidelines')}
      state={useGuidelineState(layer)}
    >
      <GuidelinesCard glyphId={glyphId} layer={layer} isReadOnly={isReadOnly} />
    </FoldedRow>
  )
}
