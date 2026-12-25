import { Text } from '@chakra-ui/react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { GlyphData } from '@/domain'
import { listUndrawnShapes } from '@/lib/glyph/undrawnShapes'

// Says that a character of a Glyphs file is not all shown.
export function UndrawnNote({
  glyph,
  glyphMap,
}: {
  glyph: GlyphData
  glyphMap: Record<string, GlyphData>
}) {
  const { t, i18n } = useTranslation()
  const kinds = useMemo(
    () => listUndrawnShapes(glyph, glyphMap),
    [glyph, glyphMap]
  )
  if (kinds.length === 0) return null
  const names = new Intl.ListFormat(i18n.language).format(
    kinds.map((kind) => t(`editor.undrawn.kinds.${kind}`))
  )
  return (
    <Text fontSize="xs" color="mutedForeground">
      {t('editor.undrawn.note', { names })}
    </Text>
  )
}
