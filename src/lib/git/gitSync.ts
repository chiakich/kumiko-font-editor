import '@/lib/git/nodeGlobals'
import git from 'isomorphic-git'
import {
  summarizeEntitySync,
  type EntitySyncReport,
} from '@/lib/git/entitySync'
import {
  fetchRemoteBranch,
  pushBranch,
  readBlobAtCommit,
  trackingRefFor,
} from '@/lib/git/remote'
import {
  openGitWorktree,
  resetWorktreeIndex,
  checkoutWorktreeBranch,
  type GitCommitAuthor,
  type GitWorktree,
} from '@/lib/git/worktree'
import { readTreeOids, writeTreeFrom } from '@/lib/git/commitTree'
import {
  moveContentHead,
  resolveContentHead,
  resolveHeadSha,
} from '@/lib/git/contentHead'
import { collectLocalChanges } from '@/lib/git/localChanges'
import {
  compareWithRemote,
  createIncorporatedCommit,
  findMergeBaseSha,
  mergeLibBlobs,
  type RemoteComparison,
} from '@/lib/git/remoteComparison'
import { serializeXmlPlist } from '@/lib/fontFormats/ufoPlist'
import { buildProjectAdapters } from '@/lib/git/projectAdapters'
import { listUfoTreePaths } from '@/lib/fontFormats/ufoMaterialize'
import {
  applyKumikoRemoteSnapshot,
  listProjectUfoSources,
  makeContents,
} from '@/lib/github/sync/kumikoUfoSync'
import { UFO_FONT_LEVEL_FILE_NAMES } from '@/lib/fontFormats/ufoFileNames'
import type { ParsedUfoFolder } from '@/lib/fontFormats/ufoFormat'
import type {
  ProjectSyncReport,
  SyncConflictResolution,
} from '@/lib/github/sync/types'
import {
  listKumikoGlyphSyncMetadataForProject,
  listSyncDirtyKumikoGlyphIds,
  loadKumikoProjectRecord,
  makeKumikoGlyphKey,
  saveKumikoProjectRecord,
  updateKumikoGlyphExportDirtyState,
  updateKumikoGlyphSyncDirtyState,
} from '@/lib/project/kumikoProjectPersistence'
import type { FileStore } from '@/lib/git/fileStore'
import {
  baseTargetForProject,
  sameGitTarget,
  withUpdatedChangeDraft,
} from '@/lib/git/collaboration'

export interface GitSyncTarget {
  projectId: string
  repo: string
  branch: string
  // The submitted draft being worked on. It only matters when someone else
  // moved it; otherwise the merge target is what can have news.
  draft?: { repo: string; branch: string } | null
}

export interface GitSyncReport extends EntitySyncReport {
  remoteHeadSha: string
  mergeBaseSha: string | null
  localHeadSha: string | null
  comparedWith: { repo: string; branch: string }
}

const DEFAULT_COMMIT_AUTHOR: GitCommitAuthor = {
  name: 'Kumiko',
  email: 'noreply@kumiko.font',
}

// Builds a sync report from the merge base, the project and the fetched remote
// head. No per-file baseline is stored anywhere: the commits are the baseline.
export const buildGitSyncReport = async (input: {
  target: GitSyncTarget
  store?: FileStore
}): Promise<GitSyncReport> => {
  const worktree = await openGitWorktree({
    projectId: input.target.projectId,
    store: input.store,
  })
  const movedDraft = input.target.draft
    ? await fetchMovedDraft(worktree, input.target.draft)
    : null
  const comparedWith = movedDraft?.target ?? {
    repo: input.target.repo,
    branch: input.target.branch,
  }
  const fetched =
    movedDraft?.fetched ??
    (await fetchRemoteBranch({ worktree, ...comparedWith }))
  const comparison = await compareWithRemote({
    worktree,
    projectId: input.target.projectId,
    remoteHeadSha: fetched.remoteHeadSha,
  })
  return {
    ...summarizeEntitySync(comparison.entries),
    remoteHeadSha: comparison.remoteHeadSha,
    mergeBaseSha: comparison.mergeBaseSha,
    localHeadSha: comparison.head.sha,
    comparedWith,
  }
}

const fetchMovedDraft = async (
  worktree: GitWorktree,
  target: { repo: string; branch: string }
) => {
  // A merged draft is usually deleted, so a missing branch is not an error.
  const fetched = await fetchRemoteBranch({ worktree, ...target }).catch(
    () => null
  )
  if (!fetched) {
    return null
  }
  const head = await resolveHeadSha(worktree)
  const mergeBaseSha = await findMergeBaseSha(
    worktree,
    head,
    fetched.remoteHeadSha
  )
  return mergeBaseSha === fetched.remoteHeadSha ? null : { target, fetched }
}

export interface GitCommitAndPushResult {
  commitSha: string
  pushedRepo: string
  pushedBranch: string
  // Exactly what the commit wrote, so bookkeeping never has to guess file names.
  writtenPaths: string[]
  // Paths the caller struck out: materialized in the worktree but deliberately
  // left unstaged, so the commit keeps the base version and they stay dirty.
  excludedPaths: string[]
}

// Commits the unsent changes and pushes. Contributors push to their own fork, so
// the push repository is separate from the one the report fetched. The commit
// goes on top of the content head, never on a newer upstream the project has not
// taken in: that would silently revert whatever others merged in between.
export const commitAndPushProject = async (input: {
  projectId: string
  // owner/repo to push to — the contributor's fork, not necessarily upstream.
  pushRepo: string
  // Branch to create or update on that fork.
  pushBranch: string
  // Upstream repo and branch a new patch branch should start from. Without
  // these a fresh worktree would commit with no common ancestor, and the
  // resulting pull request would show every file as newly added.
  baseRepo?: string | null
  baseBranch?: string | null
  message: string
  author: GitCommitAuthor
  // Struck-out paths: left out of this commit.
  // Anything omitted keeps whatever the base commit has, and stays a local
  // change for a later send.
  excludePaths?: readonly string[]
  // The same exclusion by glyph, for callers that know which glyph the user
  // struck out but not which file it lands in — the adapter owns that mapping,
  // so the UI never has to reproduce it or wait for a sync report to learn it.
  excludeGlyphIds?: readonly string[]
  store?: FileStore
}): Promise<GitCommitAndPushResult> => {
  const { projectId } = input
  const worktree = await openGitWorktree({ projectId, store: input.store })
  const project = await loadKumikoProjectRecord(projectId)

  let head = await resolveContentHead({ worktree, project, canFetch: true })
  if (!head.sha) {
    if (project?.githubSource?.commitSha) {
      throw new Error(
        '找不到這個專案匯入時的版本，無法安全送出。請先到同步狀態套用遠端更新。'
      )
    }
    if (input.baseRepo && input.baseBranch) {
      const fetched = await fetchRemoteBranch({
        worktree,
        repo: input.baseRepo,
        branch: input.baseBranch,
      })
      head = { sha: fetched.remoteHeadSha, isTrusted: false }
    }
  }

  const headOids = await readTreeOids(worktree, head.sha)
  const changes = await collectLocalChanges({
    worktree,
    projectId,
    head,
    headOids,
    excludePaths: input.excludePaths,
    excludeGlyphIds: input.excludeGlyphIds,
  })
  const commitSha = await git.commit({
    fs: worktree.fs,
    dir: worktree.dir,
    message: input.message,
    author: input.author ?? DEFAULT_COMMIT_AUTHOR,
    tree: await writeTreeFrom(worktree, head.sha, changes.oids),
    parent: head.sha ? [head.sha] : [],
    noUpdateBranch: true,
  })
  await pushCommit({
    worktree,
    repo: input.pushRepo,
    branch: input.pushBranch,
    commitSha,
  })

  return {
    commitSha,
    pushedRepo: input.pushRepo,
    pushedBranch: input.pushBranch,
    writtenPaths: changes.writtenPaths,
    excludedPaths: changes.excludedPaths,
  }
}

// HEAD moves only once the remote has the commit, so a rejected push leaves the
// changes unsent instead of half recorded.
const pushCommit = async (input: {
  worktree: GitWorktree
  repo: string
  branch: string
  commitSha: string
}) => {
  const pendingRef = `refs/kumiko/pending/${input.branch}`
  await git.writeRef({
    fs: input.worktree.fs,
    dir: input.worktree.dir,
    ref: pendingRef,
    value: input.commitSha,
    force: true,
  })
  try {
    await pushBranch({
      worktree: input.worktree,
      repo: input.repo,
      localRef: pendingRef,
      remoteRef: `refs/heads/${input.branch}`,
    })
  } catch (error) {
    // A branch tip that was never fetched surfaces as a missing object.
    if (
      error instanceof git.Errors.PushRejectedError ||
      error instanceof git.Errors.NotFoundError
    ) {
      throw new Error(
        `「${input.branch}」有這個專案還沒有的內容，請先套用遠端更新或切換到那份草稿再送出。`
      )
    }
    throw error
  }
  await moveContentHead(input.worktree, input.branch, input.commitSha)
}

export const remoteTrackingRefFor = trackingRefFor

// Reads the remote side of a pull out of the fetched commit, in the same shape
// the archive download produces, so the canonical apply logic is shared.
export const readRemoteUfoFolders = async (input: {
  worktree: GitWorktree
  remoteHeadSha: string
  projectId: string
  // Repo paths worth reading. Font-level files are always included so pulled
  // metadata lands the same way an import would put it there.
  paths: readonly string[]
}): Promise<ParsedUfoFolder[]> => {
  const project = await loadKumikoProjectRecord(input.projectId)
  if (!project) {
    return []
  }
  const sources = listProjectUfoSources(project)
  const wanted = new Set(input.paths)
  const folders: ParsedUfoFolder[] = []

  for (const source of sources) {
    const prefix = `${source.relativePath}/`
    const files: Record<string, string> = {}

    const innerPaths = new Set<string>(
      UFO_FONT_LEVEL_FILE_NAMES.map((name) => name)
    )
    for (const path of wanted) {
      if (path.startsWith(prefix)) {
        innerPaths.add(path.slice(prefix.length))
      }
    }

    for (const innerPath of innerPaths) {
      const text = await readBlobAtCommit({
        worktree: input.worktree,
        oid: input.remoteHeadSha,
        filepath: `${source.relativePath}/${innerPath}`,
      })
      if (text !== null) {
        files[innerPath] = text
      }
    }

    folders.push({
      ufoId: source.ufoId,
      relativePath: source.relativePath,
      files,
    })
  }

  return folders
}

// Takes the fetched commit into canonical records, then records that it is in.
// Statuses are recomputed here because the project may have been edited since
// the report was shown, and an edit made meanwhile must not be overwritten.
export const applyGitRemoteChanges = async (input: {
  projectId: string
  report: ProjectSyncReport
  resolutions?: Record<string, SyncConflictResolution>
  remoteHeadSha: string
  store?: FileStore
}) => {
  const { projectId, remoteHeadSha } = input
  const resolutions = input.resolutions ?? {}
  const worktree = await openGitWorktree({ projectId, store: input.store })
  const comparison = await compareWithRemote({
    worktree,
    projectId,
    remoteHeadSha,
  })
  const entries = toSyncReportEntries(comparison)
  const remoteUfos = await readRemoteUfoFolders({
    worktree,
    remoteHeadSha,
    projectId,
    paths: entries
      .filter((entry) => isPulledStatus(entry.status))
      .map((entry) => entry.path),
  })

  // lib.plist merges key by key, so canonical takes the merged file rather than
  // the remote's: the remote does not know about unsent glyphs.
  for (const ufo of remoteUfos) {
    const path = `${ufo.relativePath}/lib.plist`
    const entry = comparison.entries.find((item) => item.path === path)
    if (
      !entry ||
      (entry.status !== 'remoteModified' && entry.status !== 'conflict')
    ) {
      continue
    }
    const merged = await mergeLibBlobs(
      worktree,
      {
        base: entry.baseOid,
        ours: entry.localOid,
        theirs: entry.remoteOid,
      },
      resolutions[path]
    )
    ufo.files['lib.plist'] = serializeXmlPlist(merged.value)
  }

  const result = await applyKumikoRemoteSnapshot({
    projectId,
    report: { ...input.report, remoteHeadSha, entries },
    resolutions,
    remoteUfos,
    keepActiveDraft: true,
  })

  // Dirty flags were not reliable for this comparison, and they are all the next
  // one has: flag what turned out to differ before HEAD vouches for the rest.
  if (!comparison.head.isTrusted) {
    await flagLocalDifferences(projectId, entries, resolutions)
  }

  // With a conflict still open the project does not hold this commit yet;
  // claiming otherwise would let the next send revert the skipped entries.
  if (result.remainingConflicts === 0) {
    const commitSha = await createIncorporatedCommit({
      worktree,
      comparison,
      resolutions,
      message: `Merge ${input.report.target.ref}`,
      author: DEFAULT_COMMIT_AUTHOR,
    })
    const branch =
      (await git.currentBranch({ fs: worktree.fs, dir: worktree.dir })) ??
      input.report.target.ref
    await moveContentHead(worktree, branch, commitSha)
  }
  return result
}

const flagLocalDifferences = async (
  projectId: string,
  entries: ProjectSyncReport['entries'],
  resolutions: Record<string, SyncConflictResolution>
) => {
  const kept = entries.filter(
    (entry) =>
      entry.status === 'localModified' ||
      entry.status === 'localDeleted' ||
      (entry.status === 'conflict' && resolutions[entry.path] === 'keepLocal')
  )
  const glyphIds = new Set(
    kept.flatMap((entry) => (entry.glyphName ? [entry.glyphName] : []))
  )
  await updateKumikoGlyphSyncDirtyState(
    [...glyphIds].map((glyphId) => makeKumikoGlyphKey(projectId, glyphId)),
    1
  )
  if (
    kept.some((entry) => entry.status === 'localDeleted' || !entry.glyphName)
  ) {
    const project = await loadKumikoProjectRecord(projectId)
    if (project) {
      await saveKumikoProjectRecord({ ...project, syncDirty: 1 })
    }
  }
}

const isPulledStatus = (
  status: ProjectSyncReport['entries'][number]['status']
) =>
  status === 'remoteModified' ||
  status === 'remoteAdded' ||
  status === 'conflict'

const toSyncReportEntries = (
  comparison: RemoteComparison
): ProjectSyncReport['entries'] =>
  comparison.entries.map((entry) => ({
    kind: entry.entity.kind,
    glyphName: entry.entity.kind === 'glyph' ? entry.entity.name : null,
    fileName: entry.path.slice(entry.path.lastIndexOf('/') + 1),
    path: entry.path,
    status: entry.status,
    baselineSha: entry.baseOid,
    remoteSha: entry.remoteOid,
  }))

// Brings an already submitted draft up to date with its merge target. GitHub's
// own "update branch" merges text, which two added glyphs are enough to break.
export const updateGitDraftFromUpstream = async (input: {
  projectId: string
  upstreamRepo: string
  upstreamBranch: string
  pushRepo: string
  pushBranch: string
  store?: FileStore
}) => {
  const { projectId } = input
  const report = await buildGitSyncReport({
    target: {
      projectId,
      repo: input.upstreamRepo,
      branch: input.upstreamBranch,
    },
    store: input.store,
  })
  if (report.conflicts.length > 0) {
    throw new Error('和合併目標有衝突，請先在同步狀態選擇要保留的版本。')
  }
  const [owner = '', repo = ''] = input.upstreamRepo.split('/')
  await applyGitRemoteChanges({
    projectId,
    report: {
      target: { owner, repo, ref: input.upstreamBranch },
      remoteHeadSha: report.remoteHeadSha,
      remoteTreeTruncated: false,
      entries: [],
      conflicts: [],
      remoteChanges: [],
      localChanges: [],
      isUpToDate: false,
    },
    remoteHeadSha: report.remoteHeadSha,
    store: input.store,
  })

  const worktree = await openGitWorktree({ projectId, store: input.store })
  const commitSha = await resolveHeadSha(worktree)
  const branch = await git.currentBranch({ fs: worktree.fs, dir: worktree.dir })
  // Nothing was sent to this branch yet, so there is no draft to push.
  if (!commitSha || branch !== input.pushBranch) {
    return { commitSha }
  }
  await pushCommit({
    worktree,
    repo: input.pushRepo,
    branch: input.pushBranch,
    commitSha,
  })
  return { commitSha }
}

// A branch switch changes the project the user is looking at, rather than just
// changing where the next commit will be sent. IndexedDB holds one canonical
// project, so this intentionally hydrates every managed entity from the target
// commit after refusing to overwrite any unsent local work.
export const switchGitProjectBranch = async (input: {
  target: GitSyncTarget
  store?: FileStore
}) => {
  const project = await loadKumikoProjectRecord(input.target.projectId)
  if (!project) {
    throw new Error('找不到專案資料，無法切換版本')
  }
  const dirtyGlyphIds = await listSyncDirtyKumikoGlyphIds(
    input.target.projectId
  )
  if (dirtyGlyphIds.length > 0 || project.syncDirty === 1) {
    throw new Error('請先送出、暫存或放棄本機修改，再切換版本')
  }

  const worktree = await openGitWorktree({
    projectId: input.target.projectId,
    store: input.store,
  })
  const fetched = await fetchRemoteBranch({
    worktree,
    repo: input.target.repo,
    branch: input.target.branch,
  })
  const adapters = await buildProjectAdapters(input.target.projectId)
  const entityOwning = (path: string) => {
    for (const adapter of adapters) {
      const entity = adapter.entityOwning(path)
      if (entity) {
        return entity
      }
    }
    return null
  }
  const [remoteOids, currentPaths] = await Promise.all([
    readTreeOids(worktree, fetched.remoteHeadSha),
    listUfoTreePaths(input.target.projectId),
  ])
  const currentPathSet = new Set(currentPaths)
  const entries: ProjectSyncReport['entries'] = []
  for (const path of new Set([...currentPathSet, ...remoteOids.keys()])) {
    const entity = entityOwning(path)
    if (!entity) {
      continue
    }
    const onTarget = remoteOids.has(path)
    entries.push({
      kind: entity.kind,
      glyphName: entity.kind === 'glyph' ? entity.name : null,
      fileName: path.slice(path.lastIndexOf('/') + 1),
      path,
      // Force a full canonical hydration even when a file happens to be byte
      // identical across branches: its owning entity may have changed in a
      // sibling master or in the font-level metadata.
      status: onTarget
        ? currentPathSet.has(path)
          ? 'remoteModified'
          : 'remoteAdded'
        : 'remoteDeleted',
      baselineSha: null,
      remoteSha: onTarget ? fetched.remoteHeadSha : null,
    })
  }
  const report: ProjectSyncReport = {
    target: {
      owner: input.target.repo.split('/')[0] ?? '',
      repo: input.target.repo.split('/')[1] ?? '',
      ref: input.target.branch,
    },
    remoteHeadSha: fetched.remoteHeadSha,
    remoteTreeTruncated: false,
    entries,
    conflicts: [],
    remoteChanges: entries,
    localChanges: [],
    isUpToDate: false,
  }
  const remoteUfos = await readRemoteUfoFolders({
    worktree,
    remoteHeadSha: fetched.remoteHeadSha,
    projectId: input.target.projectId,
    paths: [...remoteOids.keys()],
  })

  // The OPFS tree is derived and is materialized again before the next commit.
  // Point HEAD at the selected branch without checking out files: the canonical
  // snapshot below is the source of truth, and noCheckout also avoids walking a
  // whole CJK font just to switch views.
  await git.writeRef({
    fs: worktree.fs,
    dir: worktree.dir,
    ref: `refs/heads/${input.target.branch}`,
    value: fetched.remoteHeadSha,
    force: true,
  })
  await checkoutWorktreeBranch({
    worktree,
    branch: input.target.branch,
    startAt: fetched.remoteHeadSha,
  })
  // HEAD moved without a checkout, so the index still describes the branch we
  // left. Clearing it makes the next sync a full rebuild against the new HEAD
  // instead of a partial one against a tree that is no longer there.
  await resetWorktreeIndex(worktree)

  const result = await applyKumikoRemoteSnapshot({
    projectId: input.target.projectId,
    report,
    remoteUfos,
  })
  const switchedProject = await loadKumikoProjectRecord(input.target.projectId)
  if (switchedProject?.sourceData?.ufo) {
    const base = baseTargetForProject(switchedProject)
    const targetRef = {
      owner: report.target.owner,
      repo: report.target.repo,
      ref: report.target.ref,
      commitSha: fetched.remoteHeadSha,
      syncedAt: Date.now(),
    }
    const collaboration =
      base && !sameGitTarget(base, targetRef)
        ? withUpdatedChangeDraft({ project: switchedProject, draft: targetRef })
        : {
            base,
            changeDrafts:
              switchedProject.sourceData.ufo.gitCollaboration?.changeDrafts ??
              [],
          }
    await saveKumikoProjectRecord({
      ...switchedProject,
      sourceData: {
        ...switchedProject.sourceData,
        ufo: {
          ...switchedProject.sourceData.ufo,
          gitCollaboration: collaboration.base
            ? {
                base: collaboration.base,
                changeDrafts: collaboration.changeDrafts,
              }
            : null,
        },
      },
      updatedAt: Date.now(),
    })
  }
  return result
}

export interface GitCommitSyncedInput {
  projectId: string
  pushedRepo: string
  pushedBranch: string
  commitSha: string
  // The paths the commit actually wrote, from commitAndPushProject.
  writtenPaths?: readonly string[]
  // Paths struck out of this commit: they stay dirty for a later send.
  excludedPaths?: readonly string[]
}

// Canonical bookkeeping after a git commit. No blob baselines are written: with
// git the merge base commit is the baseline, so the per-glyph SHA fields the
// REST transport maintains have nothing to record here.
export const markGitCommitSynced = async (input: GitCommitSyncedInput) => {
  const project = await loadKumikoProjectRecord(input.projectId)
  if (!project) {
    return
  }

  const dirtyGlyphIds = await listSyncDirtyKumikoGlyphIds(input.projectId)
  const adapters = await buildProjectAdapters(input.projectId)
  // A struck-out path was materialized but never staged, so its glyph is still
  // ahead of the branch: clearing its dirty flag would lose the change from
  // every later report.
  const excludedGlyphIds = new Set(
    (input.excludedPaths ?? []).flatMap((path) => {
      const entity = adapters
        .map((adapter) => adapter.entityOwning(path))
        .find((owned) => owned?.kind === 'glyph')
      return entity?.name ? [entity.name] : []
    })
  )
  const committedGlyphIds = dirtyGlyphIds.filter(
    (glyphId) => !excludedGlyphIds.has(glyphId)
  )
  const keys = committedGlyphIds.map((glyphId) =>
    makeKumikoGlyphKey(input.projectId, glyphId)
  )
  await updateKumikoGlyphSyncDirtyState(keys, 0)
  await updateKumikoGlyphExportDirtyState(keys, 0)
  // Any held-back path leaves the project ahead of the branch, glyph or not:
  // font-level files (fontinfo, features, kerning) carry no glyph id, so
  // counting glyphs alone would report a project as clean while a struck-out
  // font change is still unsent.
  const hasPendingChanges = (input.excludedPaths ?? []).length > 0

  const glyphs = await listKumikoGlyphSyncMetadataForProject(input.projectId)
  const timestamp = Date.now()
  const syncedTarget = {
    owner: input.pushedRepo.split('/')[0] ?? '',
    repo: input.pushedRepo.split('/')[1] ?? '',
    ref: input.pushedBranch,
    commitSha: input.commitSha,
    syncedAt: timestamp,
  }
  const collaboration = withUpdatedChangeDraft({
    project,
    draft: syncedTarget,
  })
  const liveGlyphIds = new Set(glyphs.map((glyph) => glyph.glyphId))

  // Recover glyphName → file name per UFO from the committed paths. The adapter
  // owns the path-to-entity mapping, so no naming rule is duplicated here.
  const committedNames = new Map<string, Record<string, string>>()
  for (const path of input.writtenPaths ?? []) {
    for (const [index, adapter] of adapters.entries()) {
      const entity = adapter.entityOwning(path)
      if (entity?.kind !== 'glyph' || !liveGlyphIds.has(entity.name)) {
        continue
      }
      const ufoId = listProjectUfoSources(project)[index]?.ufoId
      if (!ufoId) {
        continue
      }
      committedNames.set(ufoId, {
        ...committedNames.get(ufoId),
        [entity.name]: path.slice(path.lastIndexOf('/') + 1),
      })
      break
    }
  }

  await saveKumikoProjectRecord({
    ...project,
    syncDirty: hasPendingChanges ? 1 : 0,
    exportDirty: hasPendingChanges ? 1 : 0,
    sourceData: {
      ...project.sourceData,
      ufo: project.sourceData?.ufo
        ? {
            ...project.sourceData.ufo,
            ufos: project.sourceData.ufo.ufos?.map((ufo) => {
              // Glyphs outside this commit still need a name, and it has to be
              // the one the next materialization will pick. Deriving it any
              // other way makes contents.plist disagree with the file that gets
              // written, and the difference then reads as a rename — the old
              // path deleted, an identical one added beside it.
              const derived = makeContents(project, glyphs, ufo.ufoId, ufo)
              return {
                ...ufo,
                contents: Object.fromEntries(
                  glyphs.map((glyph) => [
                    glyph.glyphId,
                    committedNames.get(ufo.ufoId)?.[glyph.glyphId] ??
                      derived[glyph.glyphId] ??
                      `${glyph.glyphId}.glif`,
                  ])
                ),
                glyphOrder: project.glyphOrder,
              }
            }),
            lastSync: syncedTarget,
            gitCollaboration: collaboration.base
              ? {
                  base: collaboration.base,
                  changeDrafts: collaboration.changeDrafts,
                }
              : project.sourceData.ufo.gitCollaboration,
          }
        : project.sourceData?.ufo,
    },
    updatedAt: timestamp,
  })
}
