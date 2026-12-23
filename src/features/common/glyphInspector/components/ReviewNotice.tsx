import { Button, HStack, Text } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import { needsReview } from '@/lib/glyph/glyphReview'
import { useStore } from '@/store'

export function ReviewNotice({ glyphIds }: { glyphIds: string[] }) {
  const { t } = useTranslation()
  const count = useStore(
    (state) =>
      glyphIds.filter((id) => {
        const glyph = state.fontData?.glyphs[id]
        return glyph && needsReview(glyph)
      }).length
  )
  const markGlyphsReviewed = useStore((state) => state.markGlyphsReviewed)

  return count > 0 ? (
    <HStack justify="space-between" gap={2} bg="muted" borderRadius="sm" p={2}>
      <Text fontSize="xs">{t('glyphInspector.needsReview', { count })}</Text>
      <Button
        size="xs"
        flexShrink={0}
        onClick={() => markGlyphsReviewed(glyphIds)}
      >
        {t('glyphInspector.markReviewed')}
      </Button>
    </HStack>
  ) : null
}
