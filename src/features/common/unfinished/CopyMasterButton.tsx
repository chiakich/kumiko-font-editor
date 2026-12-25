import { Button, Text } from '@chakra-ui/react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { GlyphData } from '@/domain'
import { beginMaster } from '@/features/common/unfinished/masterCopies'
import { masterIdOf } from '@/lib/components/unfinishedLayers'
import { planMasterBeginning } from '@/lib/glyph/beginningMaster'
import { useStore } from '@/store'

interface CopyMasterProps {
  glyph: GlyphData
  masterId: string
}

const useCopyMasterText = ({ glyph, masterId }: CopyMasterProps) => {
  const { t } = useTranslation()
  const axes = useStore((state) => state.fontData?.axes)
  const sources = useStore((state) => state.fontData?.sources)
  const { kind, layer } = useMemo(
    () => planMasterBeginning(glyph, { axes, sources }, masterId),
    [axes, glyph, masterId, sources]
  )
  const nameOf = (id: string) => sources?.[id]?.name ?? id
  const master = nameOf(masterId)
  if (kind === 'blank') return { label: t('unfinished.drawHere') }
  if (kind === 'between') {
    return {
      label: t('unfinished.interpolateMaster'),
      hint: t('unfinished.interpolateMasterHint', { master }),
    }
  }
  const source = nameOf(masterIdOf(layer))
  return {
    label: t('unfinished.copyMaster'),
    hint: t('unfinished.copyMasterHint', { master, source }),
  }
}

export function CopyMasterButton(props: CopyMasterProps) {
  const { label, hint } = useCopyMasterText(props)
  return (
    <Button
      size="xs"
      variant="outline"
      title={hint}
      onClick={() => beginMaster(props.glyph.id, props.masterId)}
    >
      {label}
    </Button>
  )
}

// A finger cannot ask for the title of the button.
export function CopyMasterHint(props: CopyMasterProps) {
  const { hint } = useCopyMasterText(props)
  return hint ? (
    <Text
      fontSize="xs"
      color="mutedForeground"
      w="100%"
      css={{ '@media not (pointer: coarse)': { display: 'none' } }}
    >
      {hint}
    </Text>
  ) : null
}
