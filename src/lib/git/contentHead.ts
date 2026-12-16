import '@/lib/git/nodeGlobals'
import git from 'isomorphic-git'
import { hasCommit } from '@/lib/git/commitTree'
import { fetchRemoteBranch } from '@/lib/git/remote'
import type { GitWorktree } from '@/lib/git/worktree'
import type { KumikoProjectRecord } from '@/lib/project/kumikoProjectTypes'

export interface ContentHead {
  // The commit canonical records equal once unsent changes are set aside.
  sha: string | null
  // False when nothing guarantees that a record without a dirty flag matches
  // `sha`, so every entity has to be compared.
  isTrusted: boolean
}

export const resolveHeadSha = (worktree: GitWorktree) =>
  git
    .resolveRef({ fs: worktree.fs, dir: worktree.dir, ref: 'HEAD' })
    .catch(() => null)

export const resolveContentHead = async (input: {
  worktree: GitWorktree
  project: KumikoProjectRecord | null | undefined
  // A missing commit is fetched from the branch it was recorded on.
  canFetch: boolean
}): Promise<ContentHead> => {
  const { worktree, project } = input
  const head = await resolveHeadSha(worktree)
  if (head) {
    return { sha: head, isTrusted: true }
  }

  const source = project?.githubSource
  const lastSync = project?.sourceData?.ufo?.lastSync
  const importedSha = source?.commitSha ?? null
  const isFreshImport =
    !lastSync?.commitSha || lastSync.commitSha === importedSha
  const origin = isFreshImport ? source : lastSync
  const sha = origin?.commitSha ?? null
  if (!origin || !sha) {
    return { sha: null, isTrusted: false }
  }
  if (!(await hasCommit(worktree, sha)) && input.canFetch) {
    await fetchRemoteBranch({
      worktree,
      repo: `${origin.owner}/${origin.repo}`,
      branch: origin.ref,
    }).catch(() => null)
  }
  return (await hasCommit(worktree, sha))
    ? { sha, isTrusted: isFreshImport }
    : { sha: null, isTrusted: false }
}

// Moves HEAD without a checkout: files are never read from the worktree.
export const moveContentHead = async (
  worktree: GitWorktree,
  branch: string,
  sha: string
) => {
  await git.writeRef({
    fs: worktree.fs,
    dir: worktree.dir,
    ref: `refs/heads/${branch}`,
    value: sha,
    force: true,
  })
  await git.writeRef({
    fs: worktree.fs,
    dir: worktree.dir,
    ref: 'HEAD',
    value: `refs/heads/${branch}`,
    symbolic: true,
    force: true,
  })
}
