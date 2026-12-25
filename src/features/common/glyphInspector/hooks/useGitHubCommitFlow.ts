import { useDisclosure } from '@chakra-ui/react'
import { useEffect, useMemo, useState } from 'react'
import { useIsMutating, useQueryClient } from '@tanstack/react-query'
import {
  startGitHubOAuthLogin,
  type GitHubForkStatus,
} from '@/lib/github/githubAuth'
import {
  useCreateGitHubForkMutation,
  useGitHubForkStatusQuery,
  useGitHubViewerQuery,
  useLoginGitHubMutation,
  useLogoutGitHubMutation,
} from '@/lib/github/githubQueries'
import { requireSavedDraft } from '@/hooks/useFlushCurrentDraft'
import {
  listSyncDirtyKumikoGlyphIds,
  loadKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import type { FontData } from '@/domain'
import { countUnsentGlyphs } from '@/features/common/projectControl/sendState'
import { useStore } from '@/store'
import {
  buildSuggestedGitHubBranchName,
  getErrorMessage,
} from '@/features/common/glyphInspector/utils/githubCommitFlowUtils'
import type {
  GitHubCommitModalProps,
  GitHubSubmitResult,
} from '@/features/common/glyphInspector/components/GitHubCommitModal'
import {
  buildChangeReceipt,
  collectSentGlyphChanges,
} from '@/features/common/glyphInspector/utils/changeReceipt'
import {
  APPLY_REMOTE_MUTATION_KEY,
  useGitHubSyncStatus,
} from '@/features/common/glyphInspector/hooks/useGitHubSyncStatus'
import { buildGlyphCommitMessage } from '@/lib/github/sync/commitMessage'
import { useIsOverdue } from '@/features/common/glyphInspector/hooks/useIsOverdue'
import {
  isProjectEditedSince,
  listGlyphsEditedSince,
} from '@/features/common/glyphInspector/utils/comparedReport'
import { useGitSyncPrewarm } from '@/features/common/glyphInspector/hooks/useGitSyncPrewarm'
import { useTranslation } from 'react-i18next'
import {
  collaborationStateFromProjectRecord,
  createEmptyCommitDraft,
  mergeCommitDraft,
  resolveActiveCommitDraft,
  resolveForkStatusOverride,
  resolveVoidedLineKeys,
  toggleVoidedLineKey,
  type GitCollaborationState,
  type GitHubCommitDraftUpdate,
  type ScopedForkStatusOverride,
  type ScopedGitHubCommitDraft,
  type ScopedVoidedLines,
} from '@/features/common/glyphInspector/utils/gitHubCommitFlowState'
import {
  createGitHubCommit,
  createGitHubFork,
  loginGitHub,
  logoutGitHub,
  mergeGitHubUpstream,
  prepareGitHubCommitModal,
  switchGitBranch,
  type GitHubCommitFlowContext,
} from '@/features/common/glyphInspector/utils/gitHubCommitFlowActions'

const SLOW_COMPARISON_MS = 5000

interface UseGitHubCommitFlowInput {
  projectId: string | null
  projectTitle: string
  fontData: FontData | null
  hasGitHubSource: boolean
  githubRepoFullName: string | null
  canCommitToGitHub: boolean
  isCheckingQuality: boolean
  hasBlockingQualityIssues: boolean
  localDirtyGlyphIds: string[]
  localDeletedGlyphIds: string[]
}

export const useGitHubCommitFlow = ({
  projectId,
  projectTitle,
  fontData,
  hasGitHubSource,
  githubRepoFullName,
  canCommitToGitHub,
  isCheckingQuality,
  hasBlockingQualityIssues,
  localDirtyGlyphIds,
  localDeletedGlyphIds,
}: UseGitHubCommitFlowInput) => {
  const { t } = useTranslation()
  const persistenceStatus = useStore((state) => state.persistenceStatus)
  const glyphEditTimes = useStore((state) => state.glyphEditTimes)
  const projectEditTime = useStore(
    (state) => state.projectEditTimes[projectId ?? '']
  )
  const gitHubModal = useDisclosure()
  const [isPreparingGitHubCommit, setIsPreparingGitHubCommit] = useState(false)
  // The git transport does not go through a mutation, so its pending state has
  // to be tracked here or the button stays idle for the whole push.
  const [isCommittingToGitHub, setIsCommittingToGitHub] = useState(false)
  const [isUpdatingGitDraft, setIsUpdatingGitDraft] = useState(false)
  const [isSwitchingGitBranch, setIsSwitchingGitBranch] = useState(false)
  // A failed push has to stay on screen: a toast that flies away is the wrong
  // place for "nothing was changed, here is git's reason".
  const [submitErrorMessage, setSubmitErrorMessage] = useState<string | null>(
    null
  )
  const [lastSubmitResult, setLastSubmitResult] =
    useState<GitHubSubmitResult | null>(null)
  // Scoped like the commit draft: receipt keys fall back to bare glyph ids, so
  // an unscoped set would strike out a same-named glyph in another project.
  const [voidedLines, setVoidedLines] = useState<ScopedVoidedLines>({
    repoFullName: null,
    keys: [],
  })
  // Memoized so the empty fallback keeps a stable identity: it feeds the
  // suggested-message memo below.
  const voidedLineKeys = useMemo(
    () => resolveVoidedLineKeys(voidedLines, githubRepoFullName),
    [githubRepoFullName, voidedLines]
  )
  const setVoidedLineKeys = (keys: string[]) =>
    setVoidedLines({ repoFullName: githubRepoFullName, keys })
  const [gitCollaboration, setGitCollaboration] =
    useState<GitCollaborationState>({
      activeTarget: null,
      changeDrafts: [],
    })
  // The version menu shows the drafts before the send dialog is ever opened.
  useEffect(() => {
    if (!projectId || !hasGitHubSource) {
      return
    }
    let isCurrent = true
    void loadKumikoProjectRecord(projectId).then((project) => {
      if (isCurrent) {
        setGitCollaboration(collaborationStateFromProjectRecord(project))
      }
    })
    return () => {
      isCurrent = false
    }
  }, [hasGitHubSource, projectId])
  const [hasBlockingSyncConflicts, setHasBlockingSyncConflicts] =
    useState(false)
  const [forkStatusOverrideState, setForkStatusOverrideState] =
    useState<ScopedForkStatusOverride>({
      repoFullName: null,
      forkStatus: null,
    })
  const [gitHubCommitDraft, setGitHubCommitDraft] =
    useState<ScopedGitHubCommitDraft>(() => createEmptyCommitDraft(null))
  const activeCommitDraft = resolveActiveCommitDraft(
    gitHubCommitDraft,
    githubRepoFullName
  )
  const gitHubCommitMessage = activeCommitDraft.commitMessage
  // Shares the report the modal already renders (same query key, so no extra
  // fetch): it is the transport-agnostic answer to "is this glyph new upstream".
  const syncStatus = useGitHubSyncStatus({
    projectId,
    enabled: gitHubModal.open && hasGitHubSource,
  })
  const syncReport = syncStatus.report
  // Struck-out lines are excluded, so the suggestion describes the send rather
  // than the whole local diff.
  const suggestedCommitMessage = useMemo(
    () =>
      buildGlyphCommitMessage({
        ...collectSentGlyphChanges({
          report: syncReport,
          fontData,
          voidedKeys: voidedLineKeys,
        }),
        fallbackTitle: projectTitle,
      }),
    [fontData, projectTitle, syncReport, voidedLineKeys]
  )
  const gitHubBranchName = activeCommitDraft.branchName
  const updateGitHubCommitDraft = (update: GitHubCommitDraftUpdate) => {
    setGitHubCommitDraft((current) =>
      mergeCommitDraft(current, githubRepoFullName, update)
    )
  }
  const forkStatusOverride = resolveForkStatusOverride(
    forkStatusOverrideState,
    githubRepoFullName,
    hasGitHubSource
  )
  const setForkStatusOverride = (forkStatus: GitHubForkStatus | null) => {
    setForkStatusOverrideState({
      repoFullName: githubRepoFullName,
      forkStatus,
    })
  }
  const queryClient = useQueryClient()
  const viewerQuery = useGitHubViewerQuery(hasGitHubSource)
  const githubViewer = viewerQuery.data ?? null
  // Warm the git stack (chunk, worker, packfile clone, fork status) in the
  // background so the first send-panel open does not pay for all of it.
  useGitSyncPrewarm({
    projectId,
    repoFullName: githubRepoFullName,
    enabled: hasGitHubSource && Boolean(githubViewer),
  })
  const isApplyingRemote =
    useIsMutating({ mutationKey: APPLY_REMOTE_MUTATION_KEY }) > 0
  const forkStatusQuery = useGitHubForkStatusQuery({
    repo: githubRepoFullName,
    branch: null,
    enabled:
      gitHubModal.open &&
      Boolean(githubViewer && githubRepoFullName) &&
      !forkStatusOverride,
  })
  const loginMutation = useLoginGitHubMutation()
  const logoutMutation = useLogoutGitHubMutation()
  const createForkMutation = useCreateGitHubForkMutation()
  const githubForkStatus = forkStatusOverride ?? forkStatusQuery.data ?? null

  const flowContext: GitHubCommitFlowContext = {
    t,
    queryClient,
    githubRepoFullName,
    githubForkStatus,
    setForkStatusOverride,
    updateGitHubCommitDraft,
    setGitCollaboration,
  }

  const handleSwitchGitBranch = (target: { repo: string; branch: string }) =>
    switchGitBranch(flowContext, {
      projectId,
      target,
      isSwitchingGitBranch,
      setIsSwitchingGitBranch,
      flushDraft: requireSavedDraft,
    })

  const handleLoginGitHub = () =>
    loginGitHub(flowContext, {
      login: () => loginMutation.mutateAsync(startGitHubOAuthLogin),
      gitHubBranchName,
    })

  const handleLogoutGitHub = () =>
    logoutGitHub(flowContext, {
      logout: () => logoutMutation.mutateAsync(),
      isPending: logoutMutation.isPending,
    })

  const handleOpenGitHubModal = async () => {
    gitHubModal.onOpen()
    setSubmitErrorMessage(null)
    setLastSubmitResult(null)
    setVoidedLineKeys([])

    if (!fontData || !projectId || !projectTitle) {
      return
    }

    await prepareGitHubCommitModal(flowContext, {
      projectId,
      gitHubBranchName,
      githubViewer,
      canCommitToGitHub,
      persistenceStatus,
      localDirtyGlyphIds,
      setIsPreparingGitHubCommit,
      flushDraft: requireSavedDraft,
    })
  }

  const handleCreateFork = () =>
    createGitHubFork(flowContext, {
      createFork: (repoFullName) =>
        createForkMutation.mutateAsync(repoFullName),
      isPending: createForkMutation.isPending,
    })

  const handleCreateGitHubCommit = async () => {
    if (
      !fontData ||
      !projectId ||
      !projectTitle ||
      isCommittingToGitHub ||
      isCheckingQuality
    ) {
      return
    }

    await createGitHubCommit(flowContext, {
      projectId,
      projectTitle,
      gitHubBranchName,
      gitHubCommitMessage,
      suggestedCommitMessage,
      reviewedGlyphIds: syncReport?.unsentGlyphIds,
      githubViewer,
      persistenceStatus,
      isCommittingToGitHub,
      hasBlockingSyncConflicts,
      hasBlockingQualityIssues,
      changeReceipt,
      voidedLineKeys,
      flushDraft: requireSavedDraft,
      // Read back rather than cleared: struck-out changes and edits made while
      // the push ran are still unsent.
      refreshUnsentChanges: async (heldBackGlyphIds) => {
        const unsentIds = await listSyncDirtyKumikoGlyphIds(projectId)
        const state = useStore.getState()
        if (state.projectId !== projectId) {
          return
        }
        const deletedWhileSending = state.localDeletedGlyphIds.filter(
          (glyphId) =>
            heldBackGlyphIds.includes(glyphId) ||
            !localDeletedGlyphIds.includes(glyphId)
        )
        state.hydratePersistedLocalChanges(
          [...new Set([...unsentIds, ...state.dirtyGlyphIds])].filter(
            (glyphId) => !state.deletedGlyphIds.includes(glyphId)
          ),
          [...new Set([...deletedWhileSending, ...state.deletedGlyphIds])]
        )
      },
      setIsCommittingToGitHub,
      setSubmitErrorMessage,
      setLastSubmitResult,
      setVoidedLineKeys,
      loginGitHub: handleLoginGitHub,
    })
  }

  const handleMergeGitHubUpstream = () =>
    mergeGitHubUpstream(flowContext, {
      projectId,
      gitHubBranchName,
      isPending: isUpdatingGitDraft,
      setIsPending: setIsUpdatingGitDraft,
      flushDraft: requireSavedDraft,
    })

  const changeReceipt = buildChangeReceipt({
    report: syncReport,
    fontData,
    dirtyGlyphIds: localDirtyGlyphIds,
    deletedGlyphIds: localDeletedGlyphIds,
  })

  const modalProps: GitHubCommitModalProps = {
    isOpen: gitHubModal.open,
    onClose: () => {
      setHasBlockingSyncConflicts(false)
      gitHubModal.onClose()
    },
    projectId,
    githubViewer,
    githubForkStatus,
    isLoggingOutGitHub: logoutMutation.isPending,
    isLoadingGitHubForkStatus: forkStatusQuery.isFetching,
    isCreatingGitHubFork: createForkMutation.isPending,
    isPreparingGitHubCommit,
    isCreatingGitHubCommit: isCommittingToGitHub,
    // Committing before the report lands would skip the conflict gate.
    isCheckingSyncStatus: syncStatus.isLoading,
    isMergingGitHubUpstream: isUpdatingGitDraft,
    isReplacingProject:
      isUpdatingGitDraft || isSwitchingGitBranch || isApplyingRemote,
    isSwitchingGitBranch,
    canCommitToGitHub,
    gitHubCommitMessage,
    suggestedCommitMessage,
    gitHubBranchName,
    changeDrafts: gitCollaboration.changeDrafts,
    changeReceipt,
    voidedLineKeys,
    submitErrorMessage,
    forkStatusErrorMessage: forkStatusQuery.error
      ? getErrorMessage(
          forkStatusQuery.error,
          t('glyphInspector.toast.forkStatusFailedDescription')
        )
      : null,
    lastSubmitResult,
    baseSha: syncReport?.remoteHeadSha ?? null,
    onToggleVoidLine: (key) =>
      setVoidedLineKeys(toggleVoidedLineKey(voidedLineKeys, key)),
    onLoginGitHub: () => void handleLoginGitHub(),
    onLogoutGitHub: () => void handleLogoutGitHub(),
    onCreateFork: () => void handleCreateFork(),
    onCommitMessageChange: (commitMessage) =>
      updateGitHubCommitDraft({ commitMessage }),
    // Picking a draft chooses where this change is sent — it does not reload the
    // project. Switching what you edit lives in the project version menu.
    onSelectDraft: (ref) =>
      updateGitHubCommitDraft({
        branchName: ref,
        isCreatingNewBranch: false,
      }),
    onStartNewBranch: () => {
      updateGitHubCommitDraft({
        branchName: buildSuggestedGitHubBranchName(localDirtyGlyphIds),
        isCreatingNewBranch: true,
      })
    },
    onMergeUpstream: () => void handleMergeGitHubUpstream(),
    onCreateCommit: () => void handleCreateGitHubCommit(),
    isSyncEnabled: hasGitHubSource,
    onBlockingSyncConflictsChange: setHasBlockingSyncConflicts,
    hasBlockingSyncConflicts,
  }

  // Switching which version is open reloads the whole project, so it belongs to
  // the project chrome, not to the act of sending a change.
  const versionMenuProps = {
    activeTarget: gitCollaboration.activeTarget,
    changeDrafts: gitCollaboration.changeDrafts,
    forkStatus: githubForkStatus,
    isSwitching: isSwitchingGitBranch,
    onSwitchToDraft: (ref: string) => {
      if (githubForkStatus?.targetRepo) {
        void handleSwitchGitBranch({
          repo: githubForkStatus.targetRepo.fullName,
          branch: ref,
        })
      }
    },
    onSwitchToMergeTarget: () => {
      if (githubForkStatus?.sourceRepo) {
        void handleSwitchGitBranch({
          repo: githubForkStatus.sourceRepo.fullName,
          branch: githubForkStatus.sourceRepo.defaultBranch,
        })
      }
    },
  }

  const changedGlyphIds = [...localDirtyGlyphIds, ...localDeletedGlyphIds]
  const comparisonStart = syncReport?.start
  const isComparing =
    viewerQuery.isLoading || (syncStatus.isLoading && !syncReport)

  return {
    openGitHubModal: handleOpenGitHubModal,
    modalProps,
    versionMenuProps,
    pendingGlyphCount: countUnsentGlyphs(
      changeReceipt,
      comparisonStart
        ? listGlyphsEditedSince(
            comparisonStart,
            { glyphEditTimes, localDeletedGlyphIds },
            changedGlyphIds
          )
        : []
    ),
    isComparing,
    isComparingSlowly: useIsOverdue(isComparing, SLOW_COMPARISON_MS),
    hasFontChanges:
      changeReceipt.fontLines.length > 0 ||
      (comparisonStart
        ? isProjectEditedSince(comparisonStart, projectEditTime)
        : canCommitToGitHub && changedGlyphIds.length === 0),
    conflictCount: changeReceipt.conflictCount,
    hasSubmitError: Boolean(submitErrorMessage),
    isSubmitting: isCommittingToGitHub,
  }
}
