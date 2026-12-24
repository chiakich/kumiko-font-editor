import { Button } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import type { GlyphData } from '@/domain'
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
    <Button
      size="xs"
      h={7}
      px={2}
      variant="outline"
      color="whiteAlpha.900"
      title={hint}
      onClick={onClick}
    >
      {label}
    </Button>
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
