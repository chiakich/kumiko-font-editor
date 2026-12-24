import { useMemo } from 'react'
import { useGitHubCommitFlow } from '@/features/common/glyphInspector/hooks/useGitHubCommitFlow'
import { useProjectSyncDirtyStatus } from '@/features/common/glyphInspector/hooks/useProjectSyncDirtyStatus'
import { useFaultHabits } from '@/features/common/qualityCheck/hooks/useFaultHabits'
import { useQualityReport } from '@/features/common/qualityCheck/hooks/useQualityReport'
import { getProjectArchiveMetadata } from '@/lib/project/projectArchive'
import { canBeHabit } from '@/lib/qualityCheck/faultHabits'
import { listGlyphFaults } from '@/lib/qualityCheck/glyphFaults'
import { useStore } from '@/store'

const CHECK_DELAY_MS = 300

// Apart from the panel, which follows every click on the canvas.
export const useProjectBarModel = () => {
  const fontData = useStore((state) => state.fontData)
  const projectId = useStore((state) => state.projectId)
  const projectTitle = useStore((state) => state.projectTitle)
  const hasLocalChanges = useStore((state) => state.hasLocalChanges)
  const localDirtyGlyphIds = useStore((state) => state.localDirtyGlyphIds)
  const localDeletedGlyphIds = useStore((state) => state.localDeletedGlyphIds)
  const selectedProjectMetadata = getProjectArchiveMetadata() as {
    activeUfoId?: string | null
    githubSource?: {
      owner?: string
      repo?: string
      defaultBranch?: string
    } | null
  } | null
  const hasGitHubSource = Boolean(selectedProjectMetadata?.githubSource)
  const githubRepoFullName =
    selectedProjectMetadata?.githubSource?.owner &&
    selectedProjectMetadata?.githubSource?.repo
      ? `${selectedProjectMetadata.githubSource.owner}/${selectedProjectMetadata.githubSource.repo}`
      : null
  const persistedSyncDirtyQuery = useProjectSyncDirtyStatus({
    projectId,
    enabled: hasGitHubSource,
  })
  // Font settings (for example, family name) dirty the project rather than an
  // individual glyph. `hasLocalChanges` covers that in-memory interval before
  // IndexedDB has finished persisting its project-level sync flag.
  const hasRuntimeGitHubChanges =
    hasLocalChanges ||
    localDirtyGlyphIds.length > 0 ||
    localDeletedGlyphIds.length > 0
  const hasPersistedGitHubChanges = persistedSyncDirtyQuery.data ?? false
  const canCommitToGitHub = Boolean(
    projectId &&
    projectTitle &&
    hasGitHubSource &&
    (hasRuntimeGitHubChanges || hasPersistedGitHubChanges)
  )
  const { quietKinds } = useFaultHabits(
    useMemo(
      () =>
        localDirtyGlyphIds.some((id) =>
          listGlyphFaults(fontData, fontData?.glyphs[id]).some(canBeHabit)
        ),
      [fontData, localDirtyGlyphIds]
    )
  )
  const { report: commitQualityReport, progress: commitQualityProgress } =
    useQualityReport({
      fontData,
      glyphIds: localDirtyGlyphIds,
      deletedCount: localDeletedGlyphIds.length,
      quietKinds,
      isNeeded: hasGitHubSource,
      delayMs: CHECK_DELAY_MS,
    })

  const gitHubCommitFlow = useGitHubCommitFlow({
    projectId,
    projectTitle,
    fontData,
    hasGitHubSource,
    githubRepoFullName,
    canCommitToGitHub,
    isCheckingQuality: commitQualityProgress.isPending,
    hasBlockingQualityIssues: commitQualityReport.summary.hasBlockingIssues,
    localDirtyGlyphIds,
    localDeletedGlyphIds,
  })

  return {
    fontData,
    projectTitle,
    gitHubCommitFlow,
    commitQualityReport,
    commitQualityProgress,
    hasGitHubSource,
  }
}
