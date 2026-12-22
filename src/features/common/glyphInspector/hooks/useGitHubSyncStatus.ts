import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  applyRemoteSnapshot,
  buildProjectSyncReport,
  type SyncConflictResolution,
} from '@/lib/github/sync'
import { replaceOpenProject } from '@/features/common/glyphInspector/utils/reloadProject'
import { useFlushCurrentDraft } from '@/hooks/useFlushCurrentDraft'
import { useStore } from '@/store'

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
  const flushCurrentDraft = useFlushCurrentDraft()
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
      return buildProjectSyncReport({ projectId: input.projectId })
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
      // Another tab may have moved on; retrying would save over its version.
      if (useStore.getState().persistenceStatus === 'error') {
        throw new Error('有修改還沒存好，請先重新儲存，再套用遠端更新。')
      }
      await flushCurrentDraft()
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

  const setResolution = (path: string, resolution: SyncConflictResolution) =>
    setResolutions((current) => ({ ...current, [path]: resolution }))

  // The conflict list is capped for rendering, so a large set can only be
  // resolved in bulk.
  const setAllResolutions = (resolution: SyncConflictResolution) =>
    setResolutions(
      Object.fromEntries(
        (reportQuery.data?.conflicts ?? []).map((entry) => [
          entry.path,
          resolution,
        ])
      )
    )

  const report = reportQuery.data ?? null
  const unresolvedConflictCount = report
    ? report.conflicts.filter((entry) => !resolutions[entry.path]).length
    : 0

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
