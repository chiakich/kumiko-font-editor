import { Button } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import type { GlyphData } from '@/domain'
import { duplicateSelection } from '@/features/editor/wholeShapes/shapeCommands'

export function DuplicateButton({ glyph }: { glyph: GlyphData }) {
  const { t } = useTranslation()
  return (
    <Button
      size="xs"
      h={7}
      px={2}
      variant="outline"
      color="whiteAlpha.900"
      title={t('editor.shapes.duplicateHint')}
      onClick={() => duplicateSelection(glyph.id)}
    >
      {t('editor.shapes.duplicate')}
    </Button>
  )
}
