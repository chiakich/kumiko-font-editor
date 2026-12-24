import { Button, HStack } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import { switchWritingDirection } from '@/features/editor/vertical/writingDirection'
import { useIsSetInColumns } from '@/lib/preferences/writingDirection'
import { useStore } from '@/store'

const DIRECTIONS = [
  { isColumn: false, label: 'editor.writingHorizontal' },
  { isColumn: true, label: 'editor.writingVertical' },
]

export function WritingDirectionSwitch() {
  const { t } = useTranslation()
  const isInColumn = useIsSetInColumns(useStore((state) => state.projectId))

  return (
    <HStack gap={1} role="group" aria-label={t('editor.writingDirection')}>
      {DIRECTIONS.map(({ isColumn, label }) => (
        <Button
          key={label}
          size="xs"
          h={7}
          px={2.5}
          variant={isInColumn === isColumn ? 'solid' : 'ghost'}
          color={isInColumn === isColumn ? undefined : 'inherit'}
          aria-pressed={isInColumn === isColumn}
          // Typing goes on where it was.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => switchWritingDirection(isColumn)}
        >
          {t(label)}
        </Button>
      ))}
    </HStack>
  )
}
