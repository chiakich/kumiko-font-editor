import { fetchGitHubCompareStatus } from '@/lib/github/githubAuth'
import type { GitHubForkStatus } from '@/lib/github/githubAuth'
import type { GitCommitAuthor } from '@/lib/git/worktree'

export interface GitCommitSubmissionResult {
  headOwner: string
  branchName: string
  commitSha: string
  compare: GitHubForkStatus['compare']
  excludedGlyphIds: string[]
}

// Commits and pushes through the git transport, then reports the same shape the
// REST commit endpoint returns so the surrounding UI is transport-agnostic.
export const commitThroughGit = async (input: {
  projectId: string
  projectTitle: string
  branchName: string
  commitMessage: string
  forkStatus: GitHubForkStatus | null
  author: GitCommitAuthor
  // Struck out on the receipt: materialized but kept out of this commit. Paths
  // come from a loaded sync report; glyph ids work without one.
  excludePaths?: readonly string[]
  excludeGlyphIds?: readonly string[]
  reviewedGlyphIds?: readonly string[]
}): Promise<GitCommitSubmissionResult> => {
  const targetRepo = input.forkStatus?.targetRepo
  if (!targetRepo) {
    throw new Error(
      '你對這個 repo 沒有寫入權限，也還沒有 fork；請先建立 fork。'
    )
  }
  if (!input.branchName) {
    throw new Error('請輸入有效的 branch 名稱')
  }

  const { commitAndPushProjectInWorker } =
    await import('@/lib/git/gitSyncWorkerClient')

  const sourceRepo = input.forkStatus?.sourceRepo ?? null
  // Runs in the worker along with its bookkeeping: materializing, staging and
  // pushing a CJK-scale font is tens of thousands of files.
  const pushed = await commitAndPushProjectInWorker({
    projectId: input.projectId,
    pushRepo: targetRepo.fullName,
    pushBranch: input.branchName,
    // Start a new patch branch from upstream so the pull request diffs against
    // the real base instead of an unrelated history.
    baseRepo: sourceRepo?.fullName ?? null,
    baseBranch: sourceRepo?.defaultBranch ?? null,
    message: input.commitMessage || `Update ${input.projectTitle}`,
    author: input.author,
    excludePaths: input.excludePaths,
    excludeGlyphIds: input.excludeGlyphIds,
    reviewedGlyphIds: input.reviewedGlyphIds,
  })

  // The PR affordances read compare status, which stays a REST concern.
  const compare = sourceRepo
    ? await fetchGitHubCompareStatus({
        repo: sourceRepo.fullName,
        headOwner: targetRepo.owner,
        headBranch: pushed.pushedBranch,
      })
        .then((response) => response.compare)
        .catch(() => null)
    : null

  return {
    headOwner: targetRepo.owner,
    branchName: pushed.pushedBranch,
    commitSha: pushed.commitSha,
    compare,
    excludedGlyphIds: pushed.excludedGlyphIds,
  }
}
