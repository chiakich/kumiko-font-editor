import { toaster } from '@/components/ui/toaster'
import { Box, Button, HStack, Spinner, Stack, Text } from '@chakra-ui/react'
import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type {
  ProjectSyncReport,
  SyncConflict,
  SyncConflictResolution,
} from '@/lib/github/sync'
import { SyncConflictList } from '@/features/common/glyphInspector/components/SyncConflictList'
import { projectSyncDirtyStatusQueryKey } from '@/features/common/glyphInspector/hooks/useProjectSyncDirtyStatus'
import { useGitHubSyncStatus } from '@/features/common/glyphInspector/hooks/useGitHubSyncStatus'

export interface GitHubSyncSectionProps {
  isLoading: boolean
  errorMessage: string | null
  report: ProjectSyncReport | null
  resolutions: Record<string, SyncConflictResolution>
  isApplying: boolean
  unresolvedConflictCount: number
  onResolutionChange: (
    conflict: SyncConflict,
    resolution: SyncConflictResolution
  ) => void
  onResolveAll: (resolution: SyncConflictResolution) => void
  onApplyRemote: () => void
}

interface GitHubSyncSectionContainerProps {
  enabled: boolean
  projectId: string | null
  onBlockingSyncConflictsChange: (hasBlockingSyncConflicts: boolean) => void
}

export function GitHubSyncSectionContainer({
  enabled,
  projectId,
  onBlockingSyncConflictsChange,
}: GitHubSyncSectionContainerProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const syncStatus = useGitHubSyncStatus({ projectId, enabled })
  const hasBlockingSyncConflicts = Boolean(
    syncStatus.report && syncStatus.report.conflicts.length > 0
  )

  useEffect(() => {
    onBlockingSyncConflictsChange(hasBlockingSyncConflicts)
  }, [hasBlockingSyncConflicts, onBlockingSyncConflictsChange])

  const handleApplyRemoteSync = async () => {
    try {
      const result = await syncStatus.applyRemote()
      void queryClient.invalidateQueries({
        queryKey: projectSyncDirtyStatusQueryKey(projectId),
      })
      // An edit saved since the list was read can contest more than it showed.
      if (result.remainingConflicts > 0) {
        toaster.create({
          title: t('glyphInspector.toast.applyRemotePartialTitle'),
          description: t('glyphInspector.toast.applyRemotePartialDescription'),
          type: 'warning',
          duration: 4200,
          closable: true,
        })
        return
      }
      toaster.create({
        title: t('glyphInspector.toast.applyRemoteSuccessTitle'),
        description: t('glyphInspector.toast.applyRemoteSuccessDescription', {
          count: result.appliedCount,
        }),
        type: 'success',
        duration: 3200,
        closable: true,
      })
    } catch (error) {
      toaster.create({
        title: t('glyphInspector.toast.applyRemoteFailedTitle'),
        description:
          error instanceof Error
            ? error.message
            : t('glyphInspector.toast.applyRemoteFailedDescription'),
        type: 'error',
        duration: 4200,
        closable: true,
      })
    }
  }

  return (
    <GitHubSyncSection
      isLoading={syncStatus.isLoading}
      errorMessage={syncStatus.errorMessage}
      report={syncStatus.report}
      resolutions={syncStatus.resolutions}
      isApplying={syncStatus.isApplying}
      unresolvedConflictCount={syncStatus.unresolvedConflictCount}
      onResolutionChange={syncStatus.setResolution}
      onResolveAll={syncStatus.setAllResolutions}
      onApplyRemote={() => void handleApplyRemoteSync()}
    />
  )
}

export function GitHubSyncSection({
  isLoading,
  errorMessage,
  report,
  resolutions,
  isApplying,
  unresolvedConflictCount,
  onResolutionChange,
  onResolveAll,
  onApplyRemote,
}: GitHubSyncSectionProps) {
  const { t } = useTranslation()

  if (isLoading && !report) {
    return (
      <HStack gap={2} color="mutedForeground">
        <Spinner size="xs" />
        <Text fontSize="sm">{t('glyphInspector.syncChecking')}</Text>
      </HStack>
    )
  }

  if (errorMessage) {
    return (
      <Box borderWidth={1} borderRadius="lg" p={3} borderColor="orange.200">
        <Text fontSize="sm" color="warningText">
          {t('glyphInspector.syncCheckFailed', { message: errorMessage })}
        </Text>
      </Box>
    )
  }

  if (!report) {
    return null
  }

  if (report.isUpToDate) {
    const hasLocalChanges = report.localChanges.length > 0
    return (
      <Box borderWidth={1} borderRadius="lg" p={3} borderColor="green.200">
        <Text fontSize="sm" color="successText">
          {hasLocalChanges
            ? t('glyphInspector.syncLocalChanges', {
                count: report.localChanges.length,
              })
            : t('glyphInspector.syncUpToDate')}
        </Text>
      </Box>
    )
  }

  const hasRemoteChanges = report.remoteChanges.length > 0
  const conflicts = report.conflictGroups ?? []
  const hasConflicts = conflicts.length > 0

  return (
    <Box
      borderWidth={1}
      borderRadius="lg"
      p={3}
      borderColor={hasConflicts ? 'orange.300' : 'blue.200'}
    >
      <Stack gap={3}>
        {hasRemoteChanges ? (
          <Text fontSize="sm" color="infoText">
            {t('glyphInspector.syncRemoteChanges', {
              count: report.remoteChanges.length,
            })}
          </Text>
        ) : null}

        {hasConflicts ? (
          <SyncConflictList
            conflicts={conflicts}
            resolutions={resolutions}
            isApplying={isApplying}
            onResolutionChange={onResolutionChange}
            onResolveAll={onResolveAll}
          />
        ) : null}

        <HStack justify="space-between" wrap="wrap">
          <Text fontSize="xs" color="mutedForeground">
            {report.target.owner}/{report.target.repo}@{report.target.ref}
          </Text>
          <Button
            size="sm"
            colorPalette={hasConflicts ? 'orange' : 'blue'}
            onClick={onApplyRemote}
            loading={isApplying}
            disabled={hasConflicts && unresolvedConflictCount > 0}
          >
            {t('glyphInspector.syncApplyRemote')}
          </Button>
        </HStack>

        {hasConflicts && unresolvedConflictCount > 0 ? (
          <Text fontSize="xs" color="warningText">
            {t('glyphInspector.syncResolveFirst', {
              count: unresolvedConflictCount,
            })}
          </Text>
        ) : null}
      </Stack>
    </Box>
  )
}
