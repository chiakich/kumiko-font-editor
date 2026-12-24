import { Badge, Box, Button, HStack, Stack, Tag, Text } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import { restoreDismissed } from '@/features/common/qualityCheck/hooks/useQualityDismissals'
import { FaultHabitNotes } from '@/features/common/qualityCheck/components/FaultHabitNotes'
import type { FaultHabits } from '@/features/common/qualityCheck/hooks/useFaultHabits'
import type {
  QualityIssue,
  QualityIssueSeverity,
} from '@/lib/qualityCheck/qualityLint'

const severityMeta: Record<
  QualityIssueSeverity,
  { label: string; colorScheme: string }
> = {
  blocking: { label: '阻擋', colorScheme: 'red' },
  warning: { label: '警告', colorScheme: 'orange' },
  info: { label: '提示', colorScheme: 'cyan' },
}

interface LintPanelProps {
  issues: QualityIssue[]
  faultHabits: FaultHabits
  dismissedGlyphIds: string[]
  glyphCount: number
  onLocateIssue: (issue: QualityIssue) => void
}

export function LintPanel({
  issues,
  faultHabits,
  dismissedGlyphIds,
  glyphCount,
  onLocateIssue,
}: LintPanelProps) {
  const { t } = useTranslation()
  const groupedIssues = issues.reduce<Record<string, QualityIssue[]>>(
    (groups, issue) => {
      groups[issue.group] = [...(groups[issue.group] ?? []), issue]
      return groups
    },
    {}
  )

  if (glyphCount === 0) {
    return <EmptyPanel title="沒有可檢查的 glyph" />
  }

  return (
    <Stack gap={3}>
      {issues.length === 0 && !faultHabits.isCounting ? (
        <EmptyPanel title="目前沒有 lint 警告" />
      ) : null}
      {Object.entries(groupedIssues).map(([group, groupIssues]) => (
        <Box key={group} borderWidth={1} borderColor="border" bg="card">
          <HStack justify="space-between" px={3} py={2} bg="muted">
            <Text fontSize="sm" fontWeight="900">
              {group}
            </Text>
            <Tag.Root size="sm">{groupIssues.length}</Tag.Root>
          </HStack>
          <Stack gap={0} align="stretch">
            {groupIssues.map((issue) => {
              const meta = severityMeta[issue.severity]
              return (
                <HStack
                  key={issue.id}
                  justify="space-between"
                  align="center"
                  px={3}
                  py={2}
                  gap={3}
                >
                  <HStack gap={3} minW={0}>
                    <Badge colorPalette={meta.colorScheme}>{meta.label}</Badge>
                    <Text fontFamily="mono" fontSize="sm" fontWeight="900">
                      {issue.glyphName}
                    </Text>
                    <Text fontSize="sm" color="mutedForeground" lineClamp={1}>
                      {issue.message}
                    </Text>
                  </HStack>
                  <Button
                    size="xs"
                    variant="outline"
                    flexShrink={0}
                    onClick={() => onLocateIssue(issue)}
                  >
                    {t(
                      issue.faultId
                        ? 'qualityCheck.showPlace'
                        : 'qualityCheck.openGlyph'
                    )}
                  </Button>
                </HStack>
              )
            })}
          </Stack>
        </Box>
      ))}
      <Stack gap={1} px={3} _empty={{ display: 'none' }}>
        <FaultHabitNotes {...faultHabits} />
      </Stack>
      {dismissedGlyphIds.length > 0 ? (
        <HStack justify="space-between" px={3}>
          <Text fontSize="xs" color="mutedForeground">
            {t('qualityCheck.outlineDismissed', {
              count: dismissedGlyphIds.length,
            })}
          </Text>
          <Button
            size="xs"
            variant="ghost"
            flexShrink={0}
            onClick={() => restoreDismissed(dismissedGlyphIds, 'outline')}
          >
            {t('qualityCheck.restoreAll')}
          </Button>
        </HStack>
      ) : null}
    </Stack>
  )
}

function EmptyPanel({ title }: { title: string }) {
  return (
    <Box borderWidth={1} borderColor="border" bg="card" p={6}>
      <Text fontSize="sm" color="mutedForeground" fontWeight="800">
        {title}
      </Text>
    </Box>
  )
}
