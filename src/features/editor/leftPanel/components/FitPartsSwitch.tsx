import { HStack, Text } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import { Switch } from '@/components/ui/switch'
import { Tooltip } from '@/components/ui/tooltip'
import {
  setFitsParts,
  useFitsParts,
} from '@/lib/preferences/fitPartsPreference'
import { useStore } from '@/store'
import type { MasterFill } from '@/store/types'

const NONE: MasterFill[] = []

export function FitPartsSwitch() {
  const { t } = useTranslation()
  const isOn = useFitsParts()
  const label = t('editor.parts.fit')

  return (
    <Tooltip content={t('editor.parts.fitHint')}>
      <HStack
        as="label"
        justify="space-between"
        gap={3}
        minH={{ base: 11, lg: 6 }}
        cursor="pointer"
      >
        <Text fontSize="xs">{label}</Text>
        <Switch
          size="sm"
          checked={isOn}
          onCheckedChange={({ checked }) => setFitsParts(checked)}
          aria-label={label}
        />
      </HStack>
    </Tooltip>
  )
}

export function FitPartsNotes({
  isPlain,
  others = NONE,
}: {
  // The chosen part does not take the size of its place.
  isPlain: boolean
  others?: MasterFill[]
}) {
  const { t } = useTranslation()
  const sources = useStore((state) => state.fontData?.sources)

  return (
    <>
      {isPlain ? (
        <Text fontSize="xs" color="mutedForeground" role="status">
          {t('editor.parts.fitPlain')}
        </Text>
      ) : null}
      {others.length > 0 ? (
        <Text fontSize="xs" color="mutedForeground">
          {t('editor.parts.otherMasters', {
            names: others
              .map(({ masterId }) => sources?.[masterId]?.name ?? masterId)
              .join(t('masters.separator')),
          })}
        </Text>
      ) : null}
    </>
  )
}
