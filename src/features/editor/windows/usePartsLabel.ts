import { useTranslation } from 'react-i18next'
import { useEditedGlyphId } from '@/features/editor/windows/useAdjacentGlyphs'
import { getGlyphCharacter, isCjkCharacter } from '@/lib/glyph/glyphRelations'
import { useStore } from '@/store'

export const usePartsLabel = () => {
  const { t } = useTranslation()
  const glyphId = useEditedGlyphId()
  const isCjk = useStore((state) =>
    isCjkCharacter(
      getGlyphCharacter(glyphId ? state.fontData?.glyphs[glyphId] : null)
    )
  )
  return t(isCjk ? 'editor.parts.button' : 'editor.parts.related')
}
