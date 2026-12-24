import { Button, HStack, Spinner, Text } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import {
  setHabitMarked,
  type FaultHabits,
} from '@/features/common/qualityCheck/hooks/useFaultHabits'

export function FaultHabitNotes({
  habits,
  isCounting,
  markedKinds,
}: Pick<FaultHabits, 'habits' | 'isCounting' | 'markedKinds'>) {
  const { t } = useTranslation()
  if (isCounting) {
    return (
      <HStack gap={2} role="status">
        <Spinner size="xs" />
        <Text fontSize="xs" color="mutedForeground">
          {t('qualityCheck.habitCounting')}
        </Text>
      </HStack>
    )
  }
  return habits.map(({ kind, count, glyphCount }) => {
    const isMarked = markedKinds.includes(kind)
    return (
      <HStack key={kind} justify="space-between" gap={2}>
        <Text fontSize="xs" color="mutedForeground">
          {t(isMarked ? 'qualityCheck.habitMarked' : 'qualityCheck.habit', {
            name: t(`editor.outlineMarks.${kind}.title`),
            count,
            glyphCount,
          })}
        </Text>
        <Button
          size="xs"
          variant="ghost"
          flexShrink={0}
          onClick={() => setHabitMarked(kind, !isMarked)}
        >
          {t(isMarked ? 'qualityCheck.habitHide' : 'qualityCheck.habitShow')}
        </Button>
      </HStack>
    )
  })
}
