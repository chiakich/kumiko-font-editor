import { useTranslation } from 'react-i18next'
import type { GlyphData } from '@/domain'
import { BarButton } from '@/features/editor/canvas/workspace/components/BarButton'
import { duplicateSelection } from '@/features/editor/wholeShapes/shapeCommands'
import { takeTouched } from '@/features/editor/wholeShapes/touchedMarquee'

function ShapeButton({
  label,
  hint,
  onClick,
}: {
  label: string
  hint: string
  onClick: () => void
}) {
  return (
    <BarButton title={hint} onClick={onClick}>
      {label}
    </BarButton>
  )
}

export function DuplicateButton({ glyph }: { glyph: GlyphData }) {
  const { t } = useTranslation()
  return (
    <ShapeButton
      label={t('editor.shapes.duplicate')}
      hint={t('editor.shapes.duplicateHint')}
      onClick={() => duplicateSelection(glyph.id)}
    />
  )
}

export function TakeTouchedButton() {
  const { t } = useTranslation()
  return (
    <ShapeButton
      label={t('editor.shapes.takeTouched')}
      hint={t('editor.shapes.takeTouchedHint')}
      onClick={takeTouched}
    />
  )
}
