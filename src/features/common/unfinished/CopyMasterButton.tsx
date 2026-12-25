import { Button } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import type { GlyphData } from '@/domain'
import { isBlankLayer, masterIdOf } from '@/lib/components/unfinishedLayers'
import { findLayerToCopy } from '@/lib/glyph/glyphBlankness'
import { useStore } from '@/store'

export function CopyMasterButton({
  glyph,
  masterId,
}: {
  glyph: GlyphData
  masterId: string
}) {
  const { t } = useTranslation()
  const sources = useStore((state) => state.fontData?.sources)
  const createGlyphMasterLayer = useStore(
    (state) => state.createGlyphMasterLayer
  )
  const setActiveMasterId = useStore((state) => state.setActiveMasterId)
  const nameOf = (id: string) => sources?.[id]?.name ?? id
  const original = findLayerToCopy(glyph)
  const isBlank = isBlankLayer(original)

  return (
    <Button
      size="xs"
      variant="outline"
      title={
        isBlank
          ? undefined
          : t('unfinished.copyMasterHint', {
              master: nameOf(masterId),
              source: nameOf(masterIdOf(original)),
            })
      }
      onClick={() => {
        createGlyphMasterLayer(glyph.id, masterId)
        setActiveMasterId(masterId)
      }}
    >
      {t(isBlank ? 'unfinished.drawHere' : 'unfinished.copyMaster')}
    </Button>
  )
}
