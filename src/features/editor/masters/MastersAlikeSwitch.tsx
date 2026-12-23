import { HStack, Text } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import { Switch } from '@/components/ui/switch'
import { Tooltip } from '@/components/ui/tooltip'
import type { GlyphLayerData } from '@/domain'
import {
  setKeepsMastersAlike,
  useKeepsMastersAlike,
} from '@/lib/preferences/mastersAlikePreference'
import { useStore } from '@/store'

export function MastersAlikeSwitch({ layers }: { layers: GlyphLayerData[] }) {
  const { t } = useTranslation()
  const isOn = useKeepsMastersAlike()
  const hasAxes = useStore((state) =>
    Boolean(state.fontData?.axes?.axes.length)
  )
  const masters = layers.filter(({ type }) => type !== 'backup')
  if (!hasAxes || masters.length < 2) {
    return null
  }
  const label = t('masters.keepAlike')

  return (
    <Tooltip content={t('masters.keepAlikeHint')}>
      <HStack
        justify="space-between"
        gap={3}
        mt={3}
        pt={3}
        borderTop="1px solid"
        borderColor="muted"
      >
        <Text fontSize="xs">{label}</Text>
        <Switch
          size="sm"
          checked={isOn}
          onCheckedChange={({ checked }) => setKeepsMastersAlike(checked)}
          aria-label={label}
        />
      </HStack>
    </Tooltip>
  )
}
