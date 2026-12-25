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
import { ExpectedSyncError } from '@/lib/git/remoteErrors'
import {
  openGitWorktree,
  type GitCommitAuthor,
  type GitWorktree,
} from '@/lib/git/worktree'
import { hasCommit, readTreeOids, writeTreeFrom } from '@/lib/git/commitTree'
import {
  clearSupersededTip,
  moveContentHead,
  readRef,
  readSupersededTip,
  resolveContentHead,
  resolveHeadSha,
  suspendContentHead,
  clearOpenPull,
  hasOpenPull,
  markPullOpen,
  writeRef,
} from '@/lib/git/contentHead'
import {
  collectLocalChanges,
  projectRevisionOf,
  refreshSubstitutes,
  completeFromHead,
  readText,
} from '@/lib/git/localChanges'
import { describeConflicts, settleResolutions } from '@/lib/git/conflictGroups'
import { addConflictHints } from '@/lib/git/conflictHints'
import { settleNames, type SettledNames } from '@/lib/git/contestedGlyphs'
import {
  isSameBackgroundFile,
  isSameGlyphFile,
  pickDrawing,
} from '@/lib/git/glyphFileMerge'
import {
  commentDirsOf,
  compareWithRemote,
  createIncorporatedCommit,
  holdsComments,
  mergeGlyphBlobs,
  findMergeBaseSha,
  mergeLibBlobs,
  type RemoteComparison,
} from '@/lib/git/remoteComparison'
import { decodeEntities } from '@/lib/fontFormats/xmlTree'
import { readProjectDesignspace } from '@/lib/fontFormats/designspaceAxisNames'
import { isAtDesignspaceDefault } from '@/lib/fontFormats/designspace'
import { serializeXmlPlist } from '@/lib/fontFormats/ufoPlist'
import { buildProjectAdapters } from '@/lib/git/projectAdapters'
import { readListedTree } from '@/lib/git/ufoListings'
import { listUfoTreePaths } from '@/lib/fontFormats/ufoMaterialize'
import { findProjectSubstitutes } from '@/lib/fontFormats/designspaceSubstitutes'
import { buildKumikoUfoExportManifest } from '@/lib/github/sync/ufoExportManifest'
import {
  applyKumikoRemoteSnapshot,
  listProjectUfoSources,
  makeContents,
} from '@/lib/github/sync/kumikoUfoSync'
import {
  findAddedMaster,
  getUfoSource,
  listNewMasterUfos,
  withAddedMastersRecorded,
  type SentMasters,
} from '@/lib/github/sync/ufoExportSources'
import { UFO_FONT_LEVEL_FILE_NAMES } from '@/lib/fontFormats/ufoFileNames'
import type { ParsedUfoFolder } from '@/lib/fontFormats/ufoFormat'
import type {
  ProjectSyncReport,
  SyncConflict,
  SyncConflictResolution,
} from '@/lib/github/sync/types'
import {
  listKumikoGlyphSyncMetadataForProject,
  listKumikoGlyphIds,
  listSyncDirtyKumikoGlyphIds,
  loadKumikoProjectRecord,
  makeKumikoGlyphKey,
  saveKumikoProjectRecord,
  markKumikoGlyphsSent,
  updateKumikoGlyphSyncDirtyState,
} from '@/lib/project/kumikoProjectPersistence'
import type { FileStore } from '@/lib/git/fileStore'
import {
  baseTargetForProject,
  changeDraftsForProject,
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
  unsentGlyphIds: string[]
  conflictGroups: SyncConflict[]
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
    unsentGlyphIds: [...comparison.local.glyphRevisions.keys()],
    conflictGroups: await addConflictHints({
      worktree,
      conflicts: describeConflicts({
        project: comparison.project,
        entries: comparison.entries,
        hasCommonBase: comparison.mergeBaseSha !== null,
      }),
      entries: comparison.entries,
      masterDirs: commentDirsOf(comparison.project),
    }),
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
  // Paths the caller struck out: the commit keeps the head's version of them,
  // and they stay unsent.
  excludedPaths: string[]
  excludedGlyphIds: string[]
  isProjectHeldBack: boolean
  deletedPaths: string[]
  glyphIdByPath: ReadonlyMap<string, string>
  substitutePaths: ReadonlySet<string>
  glyphRevisions: ReadonlyMap<string, number>
  projectRevision: string | null
  sentMasters: SentMasters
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
  // From the report the user confirmed; a glyph edited after it is held back.
  reviewedGlyphIds?: readonly string[]
  store?: FileStore
}): Promise<GitCommitAndPushResult> => {
  const worktree = await openGitWorktree({
    projectId: input.projectId,
    store: input.store,
  })
  await settleSupersededDraft(input, worktree)
  try {
    return await sendUnsentChanges(input, worktree)
  } catch (error) {
    if (
      error instanceof DraftMovedError &&
      (await takeInHarmlessDraftMove(input, worktree, error.pendingSha))
    ) {
      return sendUnsentChanges(input, worktree)
    }
    // Any other object that is missing would be damage.
    if (
      error instanceof DraftMovedError &&
      (!error.missingOid ||
        error.missingOid ===
          (await readRef(worktree, trackingRefFor(input.pushBranch))))
    ) {
      throw new ExpectedSyncError(error.message, { cause: error })
    }
    throw error
  }
}

const sendUnsentChanges = async (
  input: Parameters<typeof commitAndPushProject>[0],
  worktree: GitWorktree
): Promise<GitCommitAndPushResult> => {
  const { projectId } = input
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
  await refreshSubstitutes(worktree, projectId, headOids)
  const changes = await collectLocalChanges({
    worktree,
    projectId,
    head,
    headOids,
    excludePaths: input.excludePaths,
    excludeGlyphIds: input.excludeGlyphIds,
    reviewedGlyphIds: input.reviewedGlyphIds,
  })
  const tip = await readSupersededTip(worktree, input.pushBranch)
  const supersededTip =
    tip && head.sha && !(await isAncestor(worktree, tip, head.sha)) ? tip : null
  // An untouched tree needs no commit: pushing the head is enough to bring a
  // draft up to date with updates that were taken in.
  const commitSha =
    head.sha && changes.oids.size === 0 && !supersededTip
      ? head.sha
      : await git.commit({
          fs: worktree.fs,
          dir: worktree.dir,
          message: input.message,
          author: input.author ?? DEFAULT_COMMIT_AUTHOR,
          tree: await writeTreeFrom(worktree, head.sha, changes.oids),
          parent: [head.sha, supersededTip].filter((sha) => sha !== null),
          noUpdateBranch: true,
        })
  await pushCommit({
    worktree,
    repo: input.pushRepo,
    branch: input.pushBranch,
    sharedBranch: input.baseBranch,
    commitSha,
  })
  await clearSupersededTip(worktree, input.pushBranch)

  return {
    commitSha,
    pushedRepo: input.pushRepo,
    pushedBranch: input.pushBranch,
    writtenPaths: changes.writtenPaths,
    excludedPaths: changes.excludedPaths,
    excludedGlyphIds: changes.excludedGlyphIds,
    isProjectHeldBack: changes.isProjectHeldBack,
    deletedPaths: [...changes.oids].flatMap(([path, oid]) =>
      oid === null ? [path] : []
    ),
    glyphIdByPath: changes.glyphIdByPath,
    substitutePaths: changes.substitutePaths,
    glyphRevisions: changes.glyphRevisions,
    projectRevision: changes.projectRevision,
    sentMasters: changes.sentMasters,
  }
}

const isAncestor = async (
  worktree: GitWorktree,
  ancestor: string,
  descendant: string
) =>
  (await findMergeBaseSha(worktree, descendant, ancestor).catch(() => null)) ===
  ancestor

// Replacing a draft an earlier version sent is only safe once the project holds
// the upstream work that draft was built on.
const settleSupersededDraft = async (
  input: Parameters<typeof commitAndPushProject>[0],
  worktree: GitWorktree
) => {
  const project = await loadKumikoProjectRecord(input.projectId)
  const head = await resolveContentHead({ worktree, project, canFetch: true })
  const tip = await readSupersededTip(worktree, input.pushBranch)
  if (!tip || !head.sha || !input.baseRepo || !input.baseBranch) {
    return
  }
  const upstream = await fetchRemoteBranch({
    worktree,
    repo: input.baseRepo,
    branch: input.baseBranch,
  })
  const builtOn = await findMergeBaseSha(worktree, tip, upstream.remoteHeadSha)
  if (builtOn && (await isAncestor(worktree, builtOn, head.sha))) {
    return
  }
  // The project may already hold all of it through an earlier pull.
  if (
    await incorporateIfSettled(
      input.projectId,
      worktree,
      input.pushBranch,
      upstream.remoteHeadSha
    )
  ) {
    return
  }
  throw new Error(
    '這份草稿是舊版 Kumiko 送出的，請先套用遠端更新再送出，才不會還原別人的修改。'
  )
}

// Takes in a commit that leaves nothing to pull or decide.
const incorporateIfSettled = async (
  projectId: string,
  worktree: GitWorktree,
  branch: string,
  remoteHeadSha: string
) => {
  const comparison = await compareWithRemote({
    worktree,
    projectId,
    remoteHeadSha,
  })
  if (
    !comparison.head.sha ||
    !summarizeEntitySync(comparison.entries).isUpToDate
  ) {
    return false
  }
  if (!comparison.head.isTrusted) {
    await flagLocalDifferences(projectId, toSyncReportEntries(comparison), {})
  }
  const commitSha = await createIncorporatedCommit({
    worktree,
    comparison,
    resolutions: {},
    message: `Merge ${branch}`,
    author: DEFAULT_COMMIT_AUTHOR,
  })
  await moveContentHead(worktree, branch, commitSha)
  return true
}

class DraftMovedError extends Error {
  // The commit the previous attempt pushed without getting an answer.
  readonly pendingSha: string | null
  readonly missingOid: string | null
  constructor(
    branch: string,
    pendingSha: string | null,
    missingOid: string | null
  ) {
    super(
      `「${branch}」有這個專案還沒有的內容，請先套用遠端更新或切換到那份草稿再送出。`
    )
    this.pendingSha = pendingSha
    this.missingOid = missingOid
  }
}

// HEAD moves only once the remote has the commit, so a rejected push leaves the
// changes unsent instead of half recorded.
const pushCommit = async (input: {
  worktree: GitWorktree
  repo: string
  branch: string
  sharedBranch: string | null | undefined
  commitSha: string
}) => {
  const { worktree } = input
  const pendingRef = `refs/kumiko/pending/${input.branch}`
  const previousPending = await readRef(worktree, pendingRef)
  await writeRef(worktree, pendingRef, input.commitSha)
  try {
    await pushBranch({
      worktree,
      repo: input.repo,
      localRef: pendingRef,
      remoteRef: `refs/heads/${input.branch}`,
      sharedBranch: input.sharedBranch,
    })
  } catch (error) {
    // A branch tip that was never fetched surfaces as a missing object.
    if (
      error instanceof git.Errors.PushRejectedError ||
      error instanceof git.Errors.NotFoundError
    ) {
      if (previousPending) {
        await writeRef(worktree, pendingRef, previousPending)
      }
      throw new DraftMovedError(
        input.branch,
        previousPending,
        error instanceof git.Errors.NotFoundError ? error.data.what : null
      )
    }
    throw error
  }
  await moveContentHead(worktree, input.branch, input.commitSha)
}

// A draft can be ahead of HEAD without holding anything to decide: our own push
// whose answer got lost, or a change to files Kumiko does not manage.
const takeInHarmlessDraftMove = async (
  input: { projectId: string; pushRepo: string; pushBranch: string },
  worktree: GitWorktree,
  pendingSha: string | null
) => {
  const fetched = await fetchRemoteBranch({
    worktree,
    repo: input.pushRepo,
    branch: input.pushBranch,
  }).catch(() => null)
  const project = await loadKumikoProjectRecord(input.projectId)
  const head = await resolveContentHead({ worktree, project, canFetch: true })
  if (!fetched || !head.sha || !head.isTrusted) {
    return false
  }
  const tip = fetched.remoteHeadSha
  if (
    tip === pendingSha &&
    (await isAncestor(worktree, head.sha, pendingSha))
  ) {
    await moveContentHead(worktree, input.pushBranch, tip)
    return true
  }
  return incorporateIfSettled(input.projectId, worktree, input.pushBranch, tip)
}

// Reads the remote side of a pull out of the fetched commit, in the same shape
// the archive download produces, so the canonical apply logic is shared.
export const readRemoteUfoFolders = async (input: {
  worktree: GitWorktree
  remoteHeadSha: string
  projectId: string
  // Repo paths worth reading. Font-level files are always included so pulled
  // metadata lands the same way an import would put it there.
  paths: readonly string[]
  oids?: ReadonlyMap<string, string>
}): Promise<ParsedUfoFolder[]> => {
  const project = await loadKumikoProjectRecord(input.projectId)
  if (!project) {
    return []
  }
  const sources = listProjectUfoSources(project)
  const wanted = new Set(input.paths)
  const folders: ParsedUfoFolder[] = []
  const oids =
    input.oids ?? (await readTreeOids(input.worktree, input.remoteHeadSha))
  // Without it every file parses the whole pack index again, which on a CJK
  // font turns seconds into many minutes. Dropped with this call.
  const cache = {}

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
      const oid = oids.get(`${source.relativePath}/${innerPath}`)
      if (oid) {
        const { blob } = await git.readBlob({
          fs: input.worktree.fs,
          dir: input.worktree.dir,
          oid,
          cache,
        })
        files[innerPath] = new TextDecoder().decode(blob)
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
  const worktree = await openGitWorktree({ projectId, store: input.store })
  if (!(await hasCommit(worktree, remoteHeadSha))) {
    const { owner, repo, ref } = input.report.target
    await fetchRemoteBranch({
      worktree,
      repo: `${owner}/${repo}`,
      branch: ref,
    })
  }
  const comparison = await compareWithRemote({
    worktree,
    projectId,
    remoteHeadSha,
  })
  const resolutions = settleResolutions(
    toSyncReportEntries(comparison),
    input.resolutions
  )
  const settledNames = settleNames(comparison.entries, resolutions)
  const displacedNames = new Set<string>()
  for (const entry of comparison.entries) {
    if (settledNames.returned.has(entry.returningName ?? '')) {
      // With all its files, not only those that upstream changed.
      entry.status = 'conflict'
      resolutions[entry.path] = 'takeRemote'
    } else if (
      settledNames.returned.size > 0 &&
      entry.path.endsWith('/lib.plist') &&
      entry.status !== 'conflict' &&
      entry.remoteOid !== null &&
      entry.remoteOid !== entry.localOid
    ) {
      // It is read merged below, and only a pulled one gives their places.
      entry.status = 'remoteModified'
    }
    if (
      entry.renamedFrom &&
      entry.entity.kind === 'glyph' &&
      entry.status === 'conflict' &&
      resolutions[entry.path] === 'takeRemote'
    ) {
      displacedNames.add(entry.entity.name)
    }
  }
  const entries = toSyncReportEntries(comparison)
  const removedDesignspace = entries.find(
    (entry) =>
      entry.status === 'remoteDeleted' &&
      entry.path === comparison.project?.sourceData?.ufo?.designspacePath
  )
  if (removedDesignspace) {
    throw new ExpectedSyncError(
      `遠端移除了「${removedDesignspace.path}」，無法直接套用，請重新匯入這個專案。`
    )
  }
  assertUfosExist(
    comparison.project,
    comparison.remoteOids,
    comparison.baseOids
  )
  const addedDesignspace = [...comparison.remoteOids.keys()].find(
    (path) => path.endsWith('.designspace') && !comparison.baseOids.has(path)
  )
  if (
    addedDesignspace &&
    comparison.project &&
    !comparison.project.sourceData?.ufo?.designspacePath &&
    listNewMasterUfos(comparison.project).length > 0
  ) {
    throw new ExpectedSyncError(
      `遠端也新增了 master（「${addedDesignspace}」），和這裡新增的無法自動合併。請先送出修改，再重新匯入這個專案。`
    )
  }
  const remoteUfos = await readRemoteUfoFolders({
    worktree,
    remoteHeadSha,
    projectId,
    paths: [
      ...entries
        .filter((entry) => isPulledStatus(entry.status))
        .map((entry) => entry.path),
      ...[...comparison.remoteOids.keys()].filter((path) =>
        path.endsWith('/contents.plist')
      ),
    ],
  })

  // lib.plist merges key by key, so canonical takes the merged file rather than
  // the remote's: the remote does not know about unsent glyphs. A pulled glyph
  // reads its production name here even if the file itself is not pulled.
  for (const ufo of remoteUfos) {
    const path = `${ufo.relativePath}/lib.plist`
    const entry = comparison.entries.find((item) => item.path === path)
    if (
      !entry ||
      entry.localOid === entry.remoteOid ||
      // What was sent and is not merged yet counts as unchanged.
      (entry.status === 'unchanged' && entry.remoteOid === null) ||
      entry.status === 'localDeleted' ||
      entry.status === 'remoteDeleted'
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
      resolutions[path],
      settledNames
    )
    ufo.files['lib.plist'] = serializeXmlPlist(merged.value)
  }

  const takenConflicts = entries.filter(
    ({ path, status }) =>
      status === 'conflict' && resolutions[path] === 'takeRemote'
  )
  const takenGlyphIds = takenConflicts.flatMap(
    ({ glyphName, renamedFrom, upstreamName }) =>
      [glyphName, renamedFrom, upstreamName].filter((name) => !!name)
  ) as string[]
  // Also those that are back to what upstream has, but not to what was sent.
  const unsentGlyphIds = new Set([
    ...comparison.local.glyphIdsChangedElsewhere,
    ...comparison.entries.flatMap(({ entity, path }) =>
      entity.kind === 'glyph' && comparison.local.oids.has(path)
        ? [entity.name]
        : []
    ),
  ])

  // Comments merge one by one, whichever drawing is kept.
  const mergedComments = new Map<string, unknown[] | undefined>()
  const mergedPaths = new Set<string>()
  const commentDirs = commentDirsOf(comparison.project)
  const blobCache = {}
  for (const entry of comparison.entries) {
    const isSettled =
      entry.keptDrawing !== undefined ||
      (entry.status === 'conflict' && resolutions[entry.path] !== undefined)
    if (!isSettled || !holdsComments(commentDirs, entry)) continue
    const merged = await mergeGlyphBlobs(
      worktree,
      {
        base: entry.baseOid,
        sent: comparison.headOids.get(entry.path) ?? null,
        ours: entry.localOid,
        theirs: entry.remoteOid,
      },
      blobCache
    )
    if (!merged) continue
    mergedComments.set(entry.path, merged.storedComments)
    const drawing =
      entry.keptDrawing ?? pickDrawing(merged, resolutions[entry.path])
    if (!merged.isTheirs(drawing)) mergedPaths.add(entry.path)
  }

  const readFormerUfos = (oids: ReadonlyMap<string, string>) =>
    readRemoteUfoFolders({
      worktree,
      remoteHeadSha,
      projectId,
      paths: [],
      oids,
    })

  // What an earlier pull left behind is not in this one either.
  const hadOpenPull = await hasOpenPull(worktree)
  const result = await applyKumikoRemoteSnapshot({
    projectId,
    report: { ...input.report, remoteHeadSha, entries },
    resolutions,
    remoteUfos,
    remoteDesignspace: await readRemoteDesignspace(
      worktree,
      comparison.project,
      remoteHeadSha
    ),
    keepActiveDraft: true,
    mergedComments,
    // Should this stop halfway, nothing else tells that HEAD lacks these.
    unsentGlyphIds: new Set([...unsentGlyphIds, ...takenGlyphIds]),
    listedUntilHeadMoves: new Set(takenGlyphIds),
    // From HEAD, not the remote: that one may file backgrounds under names this
    // project is keeping out.
    completeProject: (project) =>
      completeFromHead(worktree, project, comparison.headOids),
    formerUfos: {
      base: await readFormerUfos(comparison.baseOids),
      head: await readFormerUfos(comparison.headOids),
    },
    beforeWrite: () => markPullOpen(worktree, remoteHeadSha),
  })

  // Dirty flags were not reliable for this comparison, and they are all the next
  // one has: flag what turned out to differ before HEAD vouches for the rest.
  if (!comparison.head.isTrusted) {
    await flagLocalDifferences(projectId, entries, resolutions)
  }

  // Other files hold these from now on, which HEAD does not have yet.
  await updateKumikoGlyphSyncDirtyState(
    [...displacedNames].map((name) => makeKumikoGlyphKey(projectId, name)),
    1
  )

  // A glyph kept here can differ from HEAD now, even if it was not edited.
  const keptNames = entries.flatMap(({ glyphName, path, status }) =>
    glyphName && status === 'conflict' && resolutions[path] === 'keepLocal'
      ? [glyphName]
      : []
  )
  await updateKumikoGlyphSyncDirtyState(
    [...new Set(keptNames)].map((glyphId) =>
      makeKumikoGlyphKey(projectId, glyphId)
    ),
    1
  )
  if (comparison.mergeBaseSha === comparison.head.sha) {
    await flagSettledNames(projectId, entries, settledNames)
  }

  // With a conflict still open the project does not hold this commit yet;
  // claiming otherwise would let the next send revert the skipped entries.
  if (result.remainingConflicts === 0) {
    const commitSha = await createIncorporatedCommit({
      worktree,
      comparison,
      resolutions,
      mergedPaths,
      message: `Merge ${input.report.target.ref}`,
      author: DEFAULT_COMMIT_AUTHOR,
    })
    const branch =
      (await git.currentBranch({ fs: worktree.fs, dir: worktree.dir })) ??
      input.report.target.ref
    await moveContentHead(worktree, branch, commitSha)
    if (!hadOpenPull) {
      await clearOpenPull(worktree)
    }
    // The pull is done by now, and a flag too many only gets sent for nothing.
    await unlistRemovedGlyphs(projectId, takenConflicts).catch(() => undefined)
    await unflagSettledGlyphs(
      worktree,
      projectId,
      commitSha,
      new Set(
        takenGlyphIds.filter(
          (id) => !unsentGlyphIds.has(id) && !displacedNames.has(id)
        )
      ),
      new Set([
        ...unsentGlyphIds,
        ...takenGlyphIds,
        ...entries.flatMap(({ glyphName, status }) =>
          glyphName && (status === 'conflict' || status.startsWith('remote'))
            ? [glyphName]
            : []
        ),
      ])
    ).catch(() => undefined)
  } else {
    await flagTakenConflicts(projectId, takenConflicts, takenGlyphIds)
  }
  return result
}

// HEAD lists glyphs that are not here, and the other way round.
const flagSettledNames = async (
  projectId: string,
  entries: ProjectSyncReport['entries'],
  { kept, refused, others }: SettledNames
) => {
  if (kept.size + refused.size + others.size === 0) return
  const project = await loadKumikoProjectRecord(projectId)
  const ufo = project?.sourceData?.ufo
  if (!project || !ufo) return
  const ufos = ufo.ufos?.map((source) => {
    const contents = { ...source.contents }
    const nameByFile = new Map(
      Object.entries(contents).map(([name, fileName]) => [fileName, name])
    )
    const dir = `${source.relativePath}/${getUfoSource(project, source.ufoId, source).defaultLayer.glyphDir}/`
    const files = entries.flatMap(
      ({ path, fileName, glyphName, upstreamName, renamedFrom, remoteSha }) =>
        path === `${dir}${fileName}` && remoteSha !== null
          ? [{ fileName, name: upstreamName ?? renamedFrom ?? glyphName ?? '' }]
          : []
    )
    for (const { fileName, name } of files) {
      if (!refused.has(name)) continue
      const holder = nameByFile.get(fileName)
      const moved = holder && files.find((file) => file.name === holder)
      if (holder && (!moved || nameByFile.has(moved.fileName))) continue
      // Only the listing tells the next send that the file is not wanted.
      contents[name] ??= fileName
    }
    return { ...source, contents }
  })
  await saveKumikoProjectRecord({
    ...project,
    sourceData: { ...project.sourceData, ufo: { ...ufo, ufos } },
    syncDirty: 1,
  })
}

const unlistRemovedGlyphs = async (
  projectId: string,
  taken: ProjectSyncReport['entries']
) => {
  const removed = taken.filter(({ remoteSha }) => remoteSha === null)
  const project =
    removed.length > 0 ? await loadKumikoProjectRecord(projectId) : undefined
  const ufo = project?.sourceData?.ufo
  if (!project || !ufo?.ufos) return
  const liveIds = await listKumikoGlyphIds(projectId)
  const goneIds = new Set(
    removed.flatMap(({ glyphName }) =>
      glyphName && !liveIds.has(glyphName) ? [glyphName] : []
    )
  )
  if (goneIds.size === 0) return
  const ufos = ufo.ufos.map((source) => ({
    ...source,
    contents: Object.fromEntries(
      Object.entries(source.contents).filter(([name]) => !goneIds.has(name))
    ),
  }))
  await saveKumikoProjectRecord({
    ...project,
    sourceData: { ...project.sourceData, ufo: { ...ufo, ufos } },
  })
}

// A pull flags what may differ from the commit it makes. Whatever turned out the
// same has nothing to send.
const unflagSettledGlyphs = async (
  worktree: GitWorktree,
  projectId: string,
  headSha: string,
  // Theirs as a whole, also where a master lacks them.
  takenGlyphIds: ReadonlySet<string>,
  pulledGlyphIds: ReadonlySet<string>
) => {
  const dirtyGlyphIds = await listSyncDirtyKumikoGlyphIds(projectId)
  if (!dirtyGlyphIds.some((id) => pulledGlyphIds.has(id))) {
    return
  }
  const headOids = await readTreeOids(worktree, headSha)
  const changes = await collectLocalChanges({
    worktree,
    projectId,
    head: { sha: headSha, isTrusted: true },
    headOids,
  })
  const commentDirs = commentDirsOf(await loadKumikoProjectRecord(projectId))
  const cache = {}
  const isSame = async (path: string, oid: string | null) => {
    const headOid = headOids.get(path)
    if (oid === null || headOid === undefined) return false
    const [ours, committed] = await Promise.all([
      readText(worktree, oid, cache),
      readText(worktree, headOid, cache),
    ])
    return commentDirs.has(path.slice(0, path.lastIndexOf('/') + 1))
      ? isSameGlyphFile(ours, committed)
      : isSameBackgroundFile(ours, committed)
  }
  const changedGlyphIds = new Set(changes.glyphIdsChangedElsewhere)
  for (const [path, oid] of changes.oids) {
    const glyphId = changes.glyphIdByPath.get(path)
    if (
      glyphId &&
      !changedGlyphIds.has(glyphId) &&
      !(await isSame(path, oid))
    ) {
      changedGlyphIds.add(glyphId)
    }
  }
  await markKumikoGlyphsSent(
    dirtyGlyphIds.map((id) => makeKumikoGlyphKey(projectId, id)),
    ({ glyphId, updatedAt }) =>
      pulledGlyphIds.has(glyphId) &&
      (takenGlyphIds.has(glyphId) || !changedGlyphIds.has(glyphId)) &&
      changes.glyphRevisions.get(glyphId) === updatedAt
  )
}

// A font folder that moved would otherwise read as every glyph being deleted.
const assertUfosExist = (
  project: RemoteComparison['project'],
  oids: ReadonlyMap<string, string>,
  // Set when only our side may have added a master since then.
  baseOids?: ReadonlyMap<string, string>
) => {
  const paths = [...oids.keys()]
  const newUfoIds = new Set(
    project ? listNewMasterUfos(project).map(({ ufoId }) => ufoId) : []
  )
  for (const { relativePath, ufoId } of project
    ? listProjectUfoSources(project)
    : []) {
    const isIn = (path: string) => path.startsWith(`${relativePath}/`)
    const isOnlyOurs =
      newUfoIds.has(ufoId) ||
      (baseOids !== undefined &&
        project !== undefined &&
        findAddedMaster(project, ufoId) &&
        ![...baseOids.keys()].some(isIn))
    if (paths.length > 0 && !isOnlyOurs && !paths.some(isIn)) {
      const added = project && findAddedMaster(project, ufoId)
      if (added && !baseOids) {
        throw new ExpectedSyncError(
          `那個版本還沒有在 Kumiko 新增的 master「${added.name}」，合併之後才能切換過去。`
        )
      }
      throw new ExpectedSyncError(
        `遠端沒有「${relativePath}」，無法直接套用，請重新匯入這個專案。`
      )
    }
  }
}

const readRemoteDesignspace = async (
  worktree: GitWorktree,
  project: RemoteComparison['project'],
  oid: string
) => {
  const filepath = project?.sourceData?.ufo?.designspacePath
  return filepath ? readBlobAtCommit({ worktree, oid, filepath }) : null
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
      entry.keptDrawing !== undefined ||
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

// HEAD stays behind for now, so without a flag these would be asked again.
const flagTakenConflicts = async (
  projectId: string,
  taken: ProjectSyncReport['entries'],
  glyphIds: readonly string[]
) => {
  await updateKumikoGlyphSyncDirtyState(
    [...new Set(glyphIds)].map((id) => makeKumikoGlyphKey(projectId, id)),
    1
  )
  const isProjectChanged = taken.some(
    ({ glyphName, remoteSha, renamedFrom, upstreamName }) =>
      !glyphName || remoteSha === null || renamedFrom || upstreamName
  )
  const project = isProjectChanged && (await loadKumikoProjectRecord(projectId))
  if (project) {
    await saveKumikoProjectRecord({ ...project, syncDirty: 1 })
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
    ...(entry.keptDrawing ? { keptDrawing: entry.keptDrawing } : {}),
    ...(entry.substitute ? { substitute: entry.substitute } : {}),
    ...(entry.renamedFrom ? { renamedFrom: entry.renamedFrom } : {}),
    ...(entry.upstreamName ? { upstreamName: entry.upstreamName } : {}),
    ...(entry.formerName ? { formerName: entry.formerName } : {}),
    ...(entry.movedTo ? { movedTo: entry.movedTo } : {}),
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
  const project = await loadKumikoProjectRecord(projectId)
  const active = project?.sourceData?.ufo?.lastSync
  const isOtherDraft =
    active?.ref !== input.pushBranch &&
    (project ? changeDraftsForProject(project) : []).some(
      (draft) =>
        draft.ref === input.pushBranch &&
        `${draft.owner}/${draft.repo}` === input.pushRepo
    )
  if (isOtherDraft) {
    throw new ExpectedSyncError(
      `請先切換到「${input.pushBranch}」，再更新這份草稿。`
    )
  }
  // The branch the project came from, which need not be the default one.
  const base = project ? baseTargetForProject(project) : null
  const upstreamBranch =
    base && `${base.owner}/${base.repo}` === input.upstreamRepo
      ? base.ref
      : input.upstreamBranch
  const report = await buildGitSyncReport({
    target: { projectId, repo: input.upstreamRepo, branch: upstreamBranch },
    store: input.store,
  })
  const conflictMessage = '和合併目標有衝突，請先在同步狀態選擇要保留的版本。'
  if (report.conflicts.length > 0) {
    throw new ExpectedSyncError(conflictMessage)
  }
  const [owner = '', repo = ''] = input.upstreamRepo.split('/')
  const applied = await applyGitRemoteChanges({
    projectId,
    report: {
      target: { owner, repo, ref: upstreamBranch },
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
  // An edit saved since the report can contest what it called clean.
  if (applied.remainingConflicts > 0) {
    throw new ExpectedSyncError(conflictMessage)
  }

  const worktree = await openGitWorktree({ projectId, store: input.store })
  const commitSha = await resolveHeadSha(worktree)
  const branch = await git.currentBranch({ fs: worktree.fs, dir: worktree.dir })
  // Nothing was sent to this branch yet, so there is no draft to push. One sent
  // by an earlier version is replaced by the next send instead.
  if (
    !commitSha ||
    branch !== input.pushBranch ||
    (await readSupersededTip(worktree, input.pushBranch))
  ) {
    return { commitSha, isPushed: false }
  }
  await pushCommit({
    worktree,
    repo: input.pushRepo,
    branch: input.pushBranch,
    sharedBranch: upstreamBranch,
    commitSha,
  })
  return { commitSha, isPushed: true }
}

const glyphNameInGlif = (text: string) =>
  decodeEntities(
    /<glyph\b[^>]*?\sname\s*=\s*(?:"([^"]*)"|'([^']*)')/
      .exec(text)
      ?.slice(1)
      .find(Boolean) ?? ''
  )

// A branch switch changes the project the user is looking at, rather than just
// changing where the next commit will be sent. IndexedDB holds one canonical
// project, so this hydrates what differs on the target commit after refusing to
// overwrite any unsent local work.
export const switchGitProjectBranch = async (input: {
  target: GitSyncTarget
  store?: FileStore
}) => {
  let project = await loadKumikoProjectRecord(input.target.projectId)
  if (!project) {
    throw new ExpectedSyncError('找不到專案資料，無法切換版本')
  }
  const dirtyGlyphIds = await listSyncDirtyKumikoGlyphIds(
    input.target.projectId
  )
  if (
    dirtyGlyphIds.length > 0 ||
    project.syncDirty === 1 ||
    listNewMasterUfos(project).length > 0
  ) {
    throw new ExpectedSyncError('請先送出、暫存或放棄本機修改，再切換版本')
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
  const head = await resolveContentHead({ worktree, project, canFetch: true })
  if (head.isTrusted) {
    await refreshSubstitutes(
      worktree,
      input.target.projectId,
      await readTreeOids(worktree, head.sha)
    )
    project = (await loadKumikoProjectRecord(input.target.projectId))!
  }
  const remoteDesignspace = await readRemoteDesignspace(
    worktree,
    project,
    fetched.remoteHeadSha
  )
  const designspacePath = project.sourceData?.ufo?.designspacePath
  if (designspacePath && remoteDesignspace === null) {
    throw new Error(
      `「${input.target.branch}」沒有「${designspacePath}」，無法直接切換，請重新匯入這個專案。`
    )
  }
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
  const ufoSources = listProjectUfoSources(project)
  const readTree = async (sha: string) =>
    readListedTree(worktree, ufoSources, await readTreeOids(worktree, sha))
  const [{ oids: remoteOids, nameByPath: listedNameByPath }, manifest] =
    await Promise.all([
      readTree(fetched.remoteHeadSha),
      buildKumikoUfoExportManifest(input.target.projectId, project, {
        editedGlyphIds: new Set(),
        heldBackGlyphIds: new Set(),
      }),
    ])
  const currentPaths = [
    ...(await listUfoTreePaths(input.target.projectId, manifest)),
    // Files that a glyph has in a master it is not drawn in.
    ...manifest.ufos.flatMap(({ source, defaultLayer, undrawnGlyphIds }) =>
      Object.entries(source.contents).flatMap(([name, fileName]) =>
        undrawnGlyphIds.has(name)
          ? [`${source.relativePath}/${defaultLayer.glyphDir}/${fileName}`]
          : []
      )
    ),
  ]
  assertUfosExist(project, remoteOids)
  // Records equal a trusted head, so only glyphs the two commits disagree on
  // need reading. Anything less certain replaces the whole font.
  const headTree =
    head.isTrusted && head.sha && !(await hasOpenPull(worktree))
      ? await readTree(head.sha)
      : null
  const headOids = headTree?.oids ?? null
  const currentPathSet = new Set(currentPaths)
  const { ownerOf } = findProjectSubstitutes(
    project,
    await listKumikoGlyphIds(input.target.projectId),
    remoteDesignspace
  )
  const allEntries: ProjectSyncReport['entries'] = []
  for (const path of new Set([...currentPathSet, ...remoteOids.keys()])) {
    const entity = entityOwning(path)
    if (!entity) {
      continue
    }
    const onTarget = remoteOids.has(path)
    const name =
      entity.kind === 'glyph'
        ? (headTree?.nameByPath.get(path) ?? entity.name)
        : null
    const substitute =
      [name, listedNameByPath.get(path)].find(
        (item) => item && ownerOf(item)
      ) ?? undefined
    allEntries.push({
      kind: entity.kind,
      glyphName: substitute ? ownerOf(substitute)! : name,
      ...(substitute ? { substitute } : {}),
      fileName: path.slice(path.lastIndexOf('/') + 1),
      path,
      status: onTarget
        ? currentPathSet.has(path)
          ? 'remoteModified'
          : 'remoteAdded'
        : 'remoteDeleted',
      baselineSha: null,
      remoteSha: onTarget ? fetched.remoteHeadSha : null,
    })
  }
  // Trees are listed in no fixed order, and the last file applied becomes the
  // master a glyph opens on. Apply in reverse of how an import orders them.
  const designspace = readProjectDesignspace(project)
  const masters = Object.values(project.sources ?? {})
  const defaultMaster =
    masters.find(
      (master) =>
        designspace && isAtDesignspaceDefault(designspace, master.location)
    ) ?? masters[0]
  const applyOrder = [
    ...masters.filter((master) => master !== defaultMaster).reverse(),
    ...(defaultMaster ? [defaultMaster] : []),
  ].map((master) => master.ufoId)
  const masterPaths = [...ufoSources]
    .sort(
      (left, right) =>
        applyOrder.indexOf(left.ufoId) - applyOrder.indexOf(right.ufoId)
    )
    .map((source) => `${source.relativePath}/`)
  const masterOf = (path: string) =>
    masterPaths.findIndex((prefix) => path.startsWith(prefix))
  allEntries.sort(
    (left, right) =>
      masterOf(left.path) - masterOf(right.path) ||
      (left.path < right.path ? -1 : 1)
  )
  // A glyph file only one of the project and HEAD has was lost, or is filed
  // under another name than the project would give it.
  const isChanged = (path: string) =>
    !headOids ||
    headOids.get(path) !== remoteOids.get(path) ||
    (path.endsWith('.glif') && headOids.has(path) !== currentPathSet.has(path))
  const changedNames = new Set(
    allEntries
      .filter((entry) => entry.kind !== 'font' && isChanged(entry.path))
      .map((entry) => entry.glyphName)
  )
  const selectEntries = () =>
    allEntries.filter(
      (entry) =>
        entry.kind === 'font' ||
        changedNames.has(entry.glyphName) ||
        // A background may be filed under another name than its glyph.
        changedNames.has(listedNameByPath.get(entry.path) ?? null)
    )
  const readUfos = (entries: ProjectSyncReport['entries']) =>
    readRemoteUfoFolders({
      worktree,
      remoteHeadSha: fetched.remoteHeadSha,
      projectId: input.target.projectId,
      paths: [
        ...entries.map((entry) => entry.path),
        ...[...remoteOids.keys()].filter((path) => !path.endsWith('.glif')),
      ],
      oids: remoteOids,
    })
  const addNamesIn = (ufos: ParsedUfoFolder[]) => {
    for (const ufo of ufos) {
      for (const [path, text] of Object.entries(ufo.files)) {
        const name = path.endsWith('.glif') ? glyphNameInGlif(text) : null
        if (name) {
          changedNames.add(ownerOf(name) ?? name)
        }
      }
    }
  }
  if (head.sha && headOids) {
    // A file only the current version has may be the one a glyph came from,
    // and nothing on the target mentions it.
    addNamesIn(
      await readRemoteUfoFolders({
        worktree,
        remoteHeadSha: head.sha,
        projectId: input.target.projectId,
        paths: [...headOids.keys()].filter(
          (path) => isChanged(path) && entityOwning(path)
        ),
        oids: headOids,
      })
    )
  }
  let entries = selectEntries()
  let remoteUfos = await readUfos(entries)
  // A file can hold another glyph than its path suggests. That glyph's other
  // masters have to come along, or it would be saved without them.
  for (;;) {
    addNamesIn(remoteUfos)
    const widened = selectEntries()
    if (widened.length === entries.length) {
      break
    }
    entries = widened
    remoteUfos = await readUfos(entries)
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
  const result = await applyKumikoRemoteSnapshot({
    projectId: input.target.projectId,
    report,
    remoteUfos,
    remoteDesignspace,
    beforeWrite: () => suspendContentHead(worktree, fetched.remoteHeadSha),
  })
  await moveContentHead(worktree, input.target.branch, fetched.remoteHeadSha)
  await clearOpenPull(worktree)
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
  excludedGlyphIds?: readonly string[]
  isProjectHeldBack?: boolean
  deletedPaths?: readonly string[]
  glyphIdByPath?: ReadonlyMap<string, string>
  substitutePaths?: ReadonlySet<string>
  glyphRevisions?: ReadonlyMap<string, number>
  projectRevision?: string | null
  sentMasters?: SentMasters
}

// Canonical bookkeeping after a git commit. No blob baselines are written: with
// git the merge base commit is the baseline, so the per-glyph SHA fields the
// REST transport maintains have nothing to record here.
export const markGitCommitSynced = async (input: GitCommitSyncedInput) => {
  const { projectId, glyphRevisions } = input
  const dirtyGlyphIds = await listSyncDirtyKumikoGlyphIds(projectId)
  const adapters = await buildProjectAdapters(projectId)
  const glyphNameOf = (path: string) =>
    input.glyphIdByPath?.get(path) ??
    adapters
      .map((adapter) => adapter.entityOwning(path))
      .find((entity) => entity?.kind === 'glyph')?.name ??
    null
  const excludedGlyphIds = new Set<string | null>([
    ...(input.excludedGlyphIds ?? []),
    ...(input.excludedPaths ?? []).map(glyphNameOf),
  ])
  // A glyph edited while the push was running has a newer revision than the one
  // that was sent, and is still unsent.
  await markKumikoGlyphsSent(
    dirtyGlyphIds.map((glyphId) => makeKumikoGlyphKey(projectId, glyphId)),
    (glyph) =>
      !excludedGlyphIds.has(glyph.glyphId) &&
      (!glyphRevisions || glyphRevisions.get(glyph.glyphId) === glyph.updatedAt)
  )
  const glyphs = await listKumikoGlyphSyncMetadataForProject(projectId)

  // Loaded last, so a draft saved while the push ran is not written over.
  const storedProject = await loadKumikoProjectRecord(projectId)
  if (!storedProject) {
    return
  }
  const project = withAddedMastersRecorded(
    storedProject,
    input.sentMasters ?? { ufos: [], removedUfoIds: [] },
    input.writtenPaths ?? []
  )
  // A held-back glyph edit stays unsent on its own record. Marking the project
  // for it too would offer font settings nobody touched. Font-level files carry
  // no glyph id, so only the project can keep those unsent.
  const hasPendingChanges =
    (input.isProjectHeldBack ?? (input.excludedPaths ?? []).length > 0) ||
    (input.projectRevision !== undefined &&
      input.projectRevision !== projectRevisionOf(storedProject))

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
  const deletedPaths = input.deletedPaths && new Set(input.deletedPaths)
  const liveGlyphIds = new Set(glyphs.map((glyph) => glyph.glyphId))

  // Recover glyphName → file name per UFO from the committed paths. The adapter
  // owns the path-to-entity mapping, so no naming rule is duplicated here.
  const committedNames = new Map<string, Record<string, string>>()
  for (const path of input.writtenPaths ?? []) {
    const glyphName = glyphNameOf(path)
    const ufoId = listProjectUfoSources(project).find((source) =>
      path.startsWith(`${source.relativePath}/`)
    )?.ufoId
    if (
      !ufoId ||
      !glyphName ||
      !liveGlyphIds.has(glyphName) ||
      input.substitutePaths?.has(path)
    ) {
      continue
    }
    const dir = path.slice(0, path.lastIndexOf('/'))
    const names = committedNames.get(dir) ?? {}
    names[glyphName] = path.slice(path.lastIndexOf('/') + 1)
    committedNames.set(dir, names)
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
              const layerDir = `${ufo.relativePath}/${
                (
                  ufo.layers.find(
                    (layer) => layer.layerId === ufo.defaultLayerId
                  ) ?? ufo.layers[0]
                )?.glyphDir
              }`
              const liveContents = Object.fromEntries(
                glyphs.flatMap(({ glyphId }) => {
                  const committed = committedNames.get(layerDir)?.[glyphId]
                  // Not every glyph has to be drawn in every master.
                  if (!committed && !(glyphId in ufo.contents)) {
                    return []
                  }
                  return [
                    [
                      glyphId,
                      committed ?? derived[glyphId] ?? `${glyphId}.glif`,
                    ],
                  ]
                })
              )
              const liveFiles = new Set(Object.values(liveContents))
              // A deletion that was held back, or made while the push ran, is
              // only known from this listing.
              const unsentDeletions = Object.entries(ufo.contents).filter(
                ([glyphId, fileName]) =>
                  !liveGlyphIds.has(glyphId) &&
                  !liveFiles.has(fileName) &&
                  (deletedPaths
                    ? !deletedPaths.has(`${layerDir}/${fileName}`)
                    : excludedGlyphIds.has(glyphId))
              )
              return {
                ...ufo,
                contents: {
                  ...Object.fromEntries(unsentDeletions),
                  ...liveContents,
                },
                backgroundContents:
                  ufo.backgroundContents &&
                  Object.fromEntries(
                    Object.entries(ufo.backgroundContents).map(
                      ([glyphDir, listing]) => {
                        const dir = `${ufo.relativePath}/${glyphDir}`
                        return [
                          glyphDir,
                          {
                            ...Object.fromEntries(
                              Object.entries(listing).filter(
                                ([, fileName]) =>
                                  !deletedPaths?.has(`${dir}/${fileName}`)
                              )
                            ),
                            ...committedNames.get(dir),
                          },
                        ]
                      }
                    )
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
