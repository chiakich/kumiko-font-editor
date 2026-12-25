import '@/lib/git/nodeGlobals'
import git from 'isomorphic-git'
import { hasCommit } from '@/lib/git/commitTree'
import { fetchRemoteBranch } from '@/lib/git/remote'
import { orMissing, type GitWorktree } from '@/lib/git/gitFileSystem'
import { RemoteBranchMissingError } from '@/lib/git/remoteErrors'
import type { KumikoProjectRecord } from '@/lib/project/kumikoProjectTypes'

export interface ContentHead {
  // The commit canonical records equal once unsent changes are set aside.
  sha: string | null
  // False when nothing guarantees that a record without a dirty flag matches
  // `sha`, so every entity has to be compared.
  isTrusted: boolean
}

// Earlier versions moved HEAD onto upstream work the project had never taken
// in. Only a HEAD written under the current rule leaves this ref behind.
const CONTENT_MARKER_REF = 'refs/kumiko/content'
const REPLACING_REF = 'refs/kumiko/replacing'
// Where a ref only has to be there.
export const UNKNOWN_SHA = '0'.repeat(40)
const PULLING_REF = 'refs/kumiko/pulling'
const supersededRefFor = (branch: string) => `refs/kumiko/superseded/${branch}`

const readText = async ({ fs, dir }: GitWorktree, path: string) =>
  ((await fs.promises
    .readFile(`${dir}/.git/${path}`, 'utf8')
    .catch(orMissing)) as string | null) ?? null

// isomorphic-git takes a file that cannot be read right now for a missing one.
export const readRef = async (
  worktree: GitWorktree,
  ref: string
): Promise<string | null> => {
  const text = (await readText(worktree, ref))?.trim() ?? ''
  if (/^[0-9a-f]{40}$/.test(text)) return text
  if (text.startsWith('ref: ')) return readRef(worktree, text.slice(5))
  return git
    .resolveRef({ fs: worktree.fs, dir: worktree.dir, ref })
    .catch(() => null)
}

export const writeRef = (worktree: GitWorktree, ref: string, value: string) =>
  git.writeRef({
    fs: worktree.fs,
    dir: worktree.dir,
    ref,
    value,
    force: true,
  })

const deleteRef = (worktree: GitWorktree, ref: string) =>
  git
    .deleteRef({ fs: worktree.fs, dir: worktree.dir, ref })
    .catch(() => undefined)

export const resolveHeadSha = (worktree: GitWorktree) =>
  readRef(worktree, 'HEAD')

// The marker moves after HEAD. One that is there without a commit in it was cut
// off, and says the same as a whole one.
const hasUnfinishedMarker = async ({ fs, dir }: GitWorktree) =>
  (
    (await fs.promises.readdir(`${dir}/.git/refs/kumiko`).catch(orMissing)) ??
    []
  ).includes('content')

export const resolveContentHead = async (input: {
  worktree: GitWorktree
  project: KumikoProjectRecord | null | undefined
  // A missing commit is fetched from the branch it was recorded on.
  canFetch: boolean
}): Promise<ContentHead> => {
  const { worktree, project } = input
  const head = await resolveHeadSha(worktree)
  const source = project?.githubSource
  const isReplacing = Boolean(await readRef(worktree, REPLACING_REF))
  if (head) {
    if (isReplacing) {
      return { sha: head, isTrusted: false }
    }
    const marker = await readRef(worktree, CONTENT_MARKER_REF)
    if (
      !source?.commitSha ||
      head === source.commitSha ||
      // An earlier version can move HEAD on without moving the marker.
      marker === head ||
      (marker === null && (await hasUnfinishedMarker(worktree)))
    ) {
      return { sha: head, isTrusted: true }
    }
    const branch = await git.currentBranch({
      fs: worktree.fs,
      dir: worktree.dir,
    })
    if (branch) {
      await writeRef(worktree, supersededRefFor(branch), head)
    }
    return {
      sha: await fetchMissingCommit(
        worktree,
        source,
        source.commitSha,
        input.canFetch
      ),
      isTrusted: false,
    }
  }

  const lastSync = project?.sourceData?.ufo?.lastSync
  const importedSha = source?.commitSha ?? null
  const isFreshImport =
    !lastSync?.commitSha || lastSync.commitSha === importedSha
  const origin = isFreshImport ? source : lastSync
  const sha = origin?.commitSha ?? null
  if (!origin || !sha) {
    return { sha: null, isTrusted: false }
  }
  const available =
    (await fetchMissingCommit(worktree, origin, sha, input.canFetch)) ??
    // The branch of a merged draft is usually gone.
    (source?.commitSha && !isFreshImport
      ? await fetchMissingCommit(
          worktree,
          source,
          source.commitSha,
          input.canFetch
        )
      : null)
  return {
    sha: available,
    isTrusted: available !== null && isFreshImport && !isReplacing,
  }
}

const fetchMissingCommit = async (
  worktree: GitWorktree,
  origin: { owner: string; repo: string; ref: string },
  sha: string,
  canFetch: boolean
) => {
  if (!(await hasCommit(worktree, sha)) && canFetch) {
    await fetchRemoteBranch({
      worktree,
      repo: `${origin.owner}/${origin.repo}`,
      branch: origin.ref,
    }).catch((error: unknown) => {
      if (error instanceof RemoteBranchMissingError) return null
      throw error
    })
  }
  return (await hasCommit(worktree, sha)) ? sha : null
}

// A draft sent by an earlier version, which the next send to it replaces.
export const readSupersededTip = (worktree: GitWorktree, branch: string) =>
  readRef(worktree, supersededRefFor(branch))

export const clearSupersededTip = (worktree: GitWorktree, branch: string) =>
  deleteRef(worktree, supersededRefFor(branch))

// While canonical records are being replaced nothing vouches for them, so an
// interruption leaves a project that gets compared in full.
export const suspendContentHead = (worktree: GitWorktree, target: string) =>
  writeRef(worktree, REPLACING_REF, target)

// A pull writes clean records before HEAD holds them. Until one completes, or a
// switch replaces everything, such records can be ahead of a trusted HEAD.
export const markPullOpen = (worktree: GitWorktree, target: string) =>
  writeRef(worktree, PULLING_REF, target)

export const hasOpenPull = async (worktree: GitWorktree) =>
  Boolean(await readRef(worktree, PULLING_REF))

export const clearOpenPull = (worktree: GitWorktree) =>
  deleteRef(worktree, PULLING_REF)

// Moves HEAD without a checkout: files are never read from the worktree.
export const moveContentHead = async (
  worktree: GitWorktree,
  branch: string,
  sha: string
) => {
  await writeRef(worktree, `refs/heads/${branch}`, sha)
  await git.writeRef({
    fs: worktree.fs,
    dir: worktree.dir,
    ref: 'HEAD',
    value: `refs/heads/${branch}`,
    symbolic: true,
    force: true,
  })
  await writeRef(worktree, CONTENT_MARKER_REF, sha)
  await deleteRef(worktree, REPLACING_REF)
}

const readHeadFile = (worktree: GitWorktree) => readText(worktree, 'HEAD')

// Git makes a new HEAD together with a new config, over one that is there.
export const initKeepingHead = async (worktree: GitWorktree) => {
  const head = await readHeadFile(worktree)
  await git.init({ fs: worktree.fs, dir: worktree.dir, defaultBranch: 'main' })
  if (head !== null && (await readHeadFile(worktree)) !== head) {
    await worktree.fs.promises.writeFile(`${worktree.dir}/.git/HEAD`, head)
  }
}

// A tab closed while it wrote HEAD, or the branch that HEAD names, leaves the
// content marker, which always moves last.
export const restoreHead = async (worktree: GitWorktree) => {
  if (await resolveHeadSha(worktree)) return
  const { fs, dir } = worktree
  const named = /^ref: refs\/heads\/(\S+)\s*$/.exec(
    (await readHeadFile(worktree)) ?? ''
  )?.[1]
  const marker = await readRef(worktree, CONTENT_MARKER_REF)
  if (named && !marker) return

  let branch = named
  const branches = await git.listBranches({ fs, dir })
  for (const name of marker && !branch ? branches : []) {
    if ((await readRef(worktree, `refs/heads/${name}`)) === marker) {
      branch = name
    }
  }
  branch ??= 'main'
  if (marker) {
    await writeRef(worktree, `refs/heads/${branch}`, marker)
  } else if (branches.length > 0) {
    await suspendContentHead(worktree, UNKNOWN_SHA)
  }
  await git.writeRef({
    fs,
    dir,
    ref: 'HEAD',
    value: `refs/heads/${branch}`,
    symbolic: true,
    force: true,
  })
}
