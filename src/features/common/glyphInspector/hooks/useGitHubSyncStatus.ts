import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  applyRemoteSnapshot,
  type SyncConflict,
  type SyncConflictResolution,
} from '@/lib/github/sync'
import { buildComparedReport } from '@/features/common/glyphInspector/utils/comparedReport'
import { replaceOpenProject } from '@/features/common/glyphInspector/utils/reloadProject'
import {
  choiceForConflict,
  withConflictChoice,
} from '@/features/common/glyphInspector/utils/syncConflicts'
import { requireSavedDraft } from '@/hooks/useFlushCurrentDraft'

export const githubSyncReportQueryKey = (projectId: string | null) => [
  'githubSyncReport',
  projectId,
]

export const APPLY_REMOTE_MUTATION_KEY = ['applyRemoteGitChanges']

export const useGitHubSyncStatus = (input: {
  projectId: string | null
  enabled: boolean
}) => {
  const queryClient = useQueryClient()
  const [resolutions, setResolutions] = useState<
    Record<string, SyncConflictResolution>
  >({})

  const reportQuery = useQuery({
    queryKey: githubSyncReportQueryKey(input.projectId),
    enabled: input.enabled && Boolean(input.projectId),
    staleTime: 30_000,
    retry: false,
    queryFn: async () => {
      if (!input.projectId) {
        return null
      }
      return buildComparedReport(input.projectId)
    },
  })

  const applyMutation = useMutation({
    mutationKey: APPLY_REMOTE_MUTATION_KEY,
    mutationFn: async () => {
      const report = reportQuery.data
      if (!input.projectId || !report) {
        throw new Error('目前沒有可套用的遠端更新')
      }
      const { projectId } = input
      await requireSavedDraft()
      return replaceOpenProject(projectId, () =>
        applyRemoteSnapshot({ projectId, report, resolutions })
      )
    },
    onSuccess: () => setResolutions({}),
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: githubSyncReportQueryKey(input.projectId),
      })
    },
  })

  const report = reportQuery.data ?? null
  const conflicts = report?.conflictGroups ?? []

  const setResolution = (
    conflict: SyncConflict,
    resolution: SyncConflictResolution
  ) =>
    setResolutions((current) =>
      withConflictChoice(current, conflict, resolution)
    )

  const setAllResolutions = (resolution: SyncConflictResolution) =>
    setResolutions(
      withConflictChoice(
        {},
        { paths: conflicts.flatMap(({ paths }) => paths) },
        resolution
      )
    )

  const unresolvedConflictCount = conflicts.filter(
    (conflict) => !choiceForConflict(conflict, resolutions)
  ).length

  return {
    report,
    isLoading: reportQuery.isFetching,
    errorMessage:
      reportQuery.error instanceof Error ? reportQuery.error.message : null,
    refetch: reportQuery.refetch,
    resolutions,
    setResolution,
    setAllResolutions,
    applyRemote: applyMutation.mutateAsync,
    isApplying: applyMutation.isPending,
    unresolvedConflictCount,
  }
}

export type GitHubSyncStatusModel = ReturnType<typeof useGitHubSyncStatus>
