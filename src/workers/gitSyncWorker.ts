/// <reference lib="webworker" />
import {
  applyGitRemoteChanges,
  buildGitSyncReport,
  commitAndPushProject,
  markGitCommitSynced,
  switchGitProjectBranch,
  updateGitDraftFromUpstream,
  type GitCommitAndPushResult,
  type GitSyncReport,
  type GitSyncTarget,
} from '@/lib/git/gitSync'
import { withRepairedGitFolder } from '@/lib/git/gitFolder'
import { withDatabaseHeld } from '@/lib/project/persistence'
import type { GitCommitAuthor } from '@/lib/git/worktree'
import type {
  ProjectSyncReport,
  SyncConflictResolution,
} from '@/lib/github/sync/types'

interface BuildReportRequest {
  type: 'build-git-sync-report'
  payload: {
    requestId: string
    target: GitSyncTarget
  }
}

interface CommitAndPushRequest {
  type: 'commit-and-push'
  payload: {
    requestId: string
    projectId: string
    pushRepo: string
    pushBranch: string
    baseRepo: string | null
    baseBranch: string | null
    message: string
    author: GitCommitAuthor
    excludePaths?: readonly string[]
    excludeGlyphIds?: readonly string[]
    reviewedGlyphIds?: readonly string[]
  }
}

interface ApplyRemoteRequest {
  type: 'apply-remote'
  payload: {
    requestId: string
    projectId: string
    report: ProjectSyncReport
    resolutions?: Record<string, SyncConflictResolution>
    remoteHeadSha: string
  }
}

interface SwitchBranchRequest {
  type: 'switch-git-branch'
  payload: { requestId: string; target: GitSyncTarget }
}

interface UpdateDraftRequest {
  type: 'update-git-draft'
  payload: {
    requestId: string
    projectId: string
    upstreamRepo: string
    upstreamBranch: string
    pushRepo: string
    pushBranch: string
  }
}

type GitSyncRequest =
  | UpdateDraftRequest
  | BuildReportRequest
  | CommitAndPushRequest
  | ApplyRemoteRequest
  | SwitchBranchRequest

interface ReportSuccessResponse {
  type: 'git-sync-report-success'
  payload: {
    requestId: string
    report: GitSyncReport
  }
}

interface CommitSuccessResponse {
  type: 'git-commit-success'
  payload: {
    requestId: string
    result: GitCommitAndPushResult
  }
}

interface ApplySuccessResponse {
  type: 'git-apply-success'
  payload: {
    requestId: string
    result: Awaited<ReturnType<typeof applyGitRemoteChanges>>
  }
}

interface SwitchBranchSuccessResponse {
  type: 'git-switch-branch-success'
  payload: {
    requestId: string
    result: Awaited<ReturnType<typeof switchGitProjectBranch>>
  }
}

interface UpdateDraftSuccessResponse {
  type: 'git-update-draft-success'
  payload: {
    requestId: string
    result: Awaited<ReturnType<typeof updateGitDraftFromUpstream>>
  }
}

interface ErrorResponse {
  type: 'git-sync-error'
  payload: {
    requestId: string
    message: string
  }
}

type GitSyncResponse =
  | ReportSuccessResponse
  | CommitSuccessResponse
  | ApplySuccessResponse
  | SwitchBranchSuccessResponse
  | UpdateDraftSuccessResponse
  | ErrorResponse

const post = (message: GitSyncResponse) => self.postMessage(message)

// Each step reads refs and records a concurrent one could move, from another
// tab included.
const withProjectLock = (projectId: string, task: () => Promise<void>) =>
  navigator.locks
    ? navigator.locks.request(`kumiko-git-sync:${projectId}`, task)
    : task()

self.onmessage = (event: MessageEvent<GitSyncRequest>) => {
  const request = event.data
  if (!request?.payload?.requestId) {
    return
  }
  const { payload } = request
  void withProjectLock(
    'target' in payload ? payload.target.projectId : payload.projectId,
    // A comparison stores nothing, and its download can take long.
    () =>
      request.type === 'build-git-sync-report'
        ? handleRequest(request)
        : withDatabaseHeld(() => handleRequest(request))
  )
}

const handleRequest = async (request: GitSyncRequest) => {
  const { requestId } = request.payload

  try {
    if (request.type === 'build-git-sync-report') {
      post({
        type: 'git-sync-report-success',
        payload: {
          requestId,
          report: await withRepairedGitFolder(
            { projectId: request.payload.target.projectId },
            () => buildGitSyncReport({ target: request.payload.target })
          ),
        },
      })
      return
    }

    if (request.type === 'commit-and-push') {
      const {
        projectId,
        pushRepo,
        pushBranch,
        baseRepo,
        baseBranch,
        message,
        author,
        excludePaths,
        excludeGlyphIds,
        reviewedGlyphIds,
      } = request.payload
      const result = await withRepairedGitFolder({ projectId }, () =>
        commitAndPushProject({
          projectId,
          pushRepo,
          pushBranch,
          baseRepo,
          baseBranch,
          message,
          author,
          excludePaths,
          excludeGlyphIds,
          reviewedGlyphIds,
        })
      )
      // Bookkeeping stays next to the commit: it reverses the paths the commit
      // actually wrote, so it must not run against a different materialization.
      await markGitCommitSynced({ projectId, ...result })
      post({ type: 'git-commit-success', payload: { requestId, result } })
      return
    }

    if (request.type === 'apply-remote') {
      const { projectId, report, resolutions, remoteHeadSha } = request.payload
      post({
        type: 'git-apply-success',
        payload: {
          requestId,
          result: await withRepairedGitFolder({ projectId }, () =>
            applyGitRemoteChanges({
              projectId,
              report,
              resolutions,
              remoteHeadSha,
            })
          ),
        },
      })
      return
    }

    if (request.type === 'update-git-draft') {
      post({
        type: 'git-update-draft-success',
        payload: {
          requestId,
          result: await withRepairedGitFolder(request.payload, () =>
            updateGitDraftFromUpstream(request.payload)
          ),
        },
      })
      return
    }

    if (request.type === 'switch-git-branch') {
      post({
        type: 'git-switch-branch-success',
        payload: {
          requestId,
          result: await withRepairedGitFolder(
            { projectId: request.payload.target.projectId },
            () => switchGitProjectBranch({ target: request.payload.target })
          ),
        },
      })
    }
  } catch (error) {
    post({
      type: 'git-sync-error',
      payload: {
        requestId,
        message: error instanceof Error ? error.message : 'git 同步操作失敗。',
      },
    })
  }
}

export {}
