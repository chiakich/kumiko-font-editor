import { vi } from 'vitest'
import git from 'isomorphic-git'
import { RemoteBranchMissingError } from '@/lib/git/remoteErrors'
import type { GitWorktree } from '@/lib/git/worktree'

// Branch tips keyed by `owner/repo:branch`; objects live in the local store.
export const heads = new Map<string, string>()

const push = async (input: {
  worktree: GitWorktree
  repo: string
  localRef: string
  remoteRef: string
}) => {
  const { worktree } = input
  const sha = await git.resolveRef({
    fs: worktree.fs,
    dir: worktree.dir,
    ref: input.localRef,
  })
  const key = `${input.repo}:${input.remoteRef.replace('refs/heads/', '')}`
  const tip = heads.get(key)
  const bases = tip
    ? await git.findMergeBase({
        fs: worktree.fs,
        dir: worktree.dir,
        oids: [sha, tip],
      })
    : []
  if (tip && bases[0] !== tip) {
    throw new git.Errors.PushRejectedError('not-fast-forward')
  }
  heads.set(key, sha)
  return { ok: true }
}

export const pushBranch = vi.fn(push)

export const resetRemote = () => {
  heads.clear()
  pushBranch.mockReset()
  pushBranch.mockImplementation(push)
}

export const fetchRemoteBranch = async (input: {
  repo: string
  branch: string
}) => {
  const remoteHeadSha = heads.get(`${input.repo}:${input.branch}`)
  if (!remoteHeadSha) {
    throw new RemoteBranchMissingError(input.repo, input.branch)
  }
  return { remoteHeadSha, mergeBaseSha: null, localHeadSha: null }
}
