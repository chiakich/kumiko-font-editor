import { Badge, Box, Button, HStack, Stack, Tag, Text } from '@chakra-ui/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { restoreDismissed } from '@/features/common/qualityCheck/hooks/useQualityDismissals'
import { FaultHabitNotes } from '@/features/common/qualityCheck/components/FaultHabitNotes'
import type { FaultHabits } from '@/features/common/qualityCheck/hooks/useFaultHabits'
import type {
  QualityIssue,
  QualityIssueSeverity,
} from '@/lib/qualityCheck/qualityLint'

// The most severe first, for groups and for what is in them.
const severities: QualityIssueSeverity[] = ['blocking', 'warning', 'info']

const severityMeta: Record<
  QualityIssueSeverity,
  { label: string; colorScheme: string }
> = {
  blocking: { label: '阻擋', colorScheme: 'red' },
  warning: { label: '警告', colorScheme: 'orange' },
  info: { label: '提示', colorScheme: 'cyan' },
}

// A whole font can have thousands of them.
const ISSUES_PER_STEP = 100

interface LintPanelProps {
  issues: QualityIssue[]
  faultHabits: FaultHabits
  dismissedGlyphIds: string[]
  glyphCount: number
  unreadCount: number
  onLocateIssue: (issue: QualityIssue) => void
}

export function LintPanel({
  issues,
  faultHabits,
  dismissedGlyphIds,
  glyphCount,
  unreadCount,
  onLocateIssue,
}: LintPanelProps) {
  const { t } = useTranslation()
  const [shownCount, setShownCount] = useState(ISSUES_PER_STEP)
  const groupedIssues = new Map<string, QualityIssue[]>()
  for (const severity of severities) {
    for (const issue of issues) {
      if (issue.severity !== severity) continue
      const group = groupedIssues.get(issue.group)
      if (group) group.push(issue)
      else groupedIssues.set(issue.group, [issue])
    }
  }

  if (glyphCount === 0 && unreadCount === 0) {
    return <EmptyPanel title="沒有可檢查的 glyph" />
  }

  return (
    <Stack gap={3}>
      {unreadCount > 0 ? (
        <Text px={3} fontSize="xs" color="warningText" role="status">
          {t('qualityCheck.unread', { count: unreadCount })}
        </Text>
      ) : null}
      {issues.length === 0 && !faultHabits.isCounting ? (
        <EmptyPanel title="目前沒有 lint 警告" />
      ) : null}
      {[...groupedIssues].map(([group, groupIssues]) => (
        <Box key={group} borderWidth={1} borderColor="border" bg="card">
          <HStack justify="space-between" px={3} py={2} bg="muted">
            <Text fontSize="sm" fontWeight="900">
              {group}
            </Text>
            <Tag.Root size="sm">{groupIssues.length}</Tag.Root>
          </HStack>
          <Stack gap={0} align="stretch">
            {groupIssues.slice(0, shownCount).map((issue) => {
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
          {groupIssues.length > shownCount ? (
            <Button
              size="xs"
              variant="ghost"
              m={2}
              onClick={() => setShownCount(shownCount + ISSUES_PER_STEP)}
            >
              {t('qualityCheck.showMore', {
                count: groupIssues.length - shownCount,
              })}
            </Button>
          ) : null}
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
