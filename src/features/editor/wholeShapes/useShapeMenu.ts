import { useTranslation } from 'react-i18next'
import type { GlyphData } from '@/domain'
import type { LockMenuItem } from '@/features/editor/locks/useLockMenu'
import { duplicateSelection } from '@/features/editor/wholeShapes/shapeCommands'

export const useShapeMenu = (
  glyph: GlyphData | null,
  canDuplicate: boolean
): LockMenuItem[] => {
  const { t } = useTranslation()
  return glyph
    ? [
        {
          id: 'duplicate',
          label: t('editor.shapes.duplicate'),
          isDisabled: !canDuplicate,
          run: () => duplicateSelection(glyph.id),
        },
      ]
    : []
}
