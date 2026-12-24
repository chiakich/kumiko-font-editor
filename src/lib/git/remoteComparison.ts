import '@/lib/git/nodeGlobals'
import git from 'isomorphic-git'
import { serializeXmlPlist } from '@/lib/fontFormats/ufoPlist'
import {
  readTreeOids,
  writeTextBlob,
  writeTreeFrom,
} from '@/lib/git/commitTree'
import { resolveContentHead, type ContentHead } from '@/lib/git/contentHead'
import {
  isSamePlistValue,
  mergePlistDict,
  mergeUfoLib,
  withoutNames,
} from '@/lib/git/derivedPlistMerge'
import { findProjectSubstitutes } from '@/lib/fontFormats/designspaceSubstitutes'
import { resolveEntityStatus, type EntitySyncEntry } from '@/lib/git/entitySync'
import {
  isSameGlyphFile,
  mergeGlyphFiles,
  pickDrawing,
} from '@/lib/git/glyphFileMerge'
import {
  collectLocalChanges,
  readPlistDict,
  readText,
  refreshSubstitutes,
  type LocalChanges,
} from '@/lib/git/localChanges'
import { buildProjectAdapters } from '@/lib/git/projectAdapters'
import { readListedTree, type ListedTree } from '@/lib/git/ufoListings'
import type { GitWorktree } from '@/lib/git/worktree'
import {
  getUfoSource,
  isBraceUfo,
  listNewMasterUfos,
  listProjectUfoSources,
} from '@/lib/github/sync/ufoExportSources'
import type { SyncConflictResolution } from '@/lib/github/sync/types'
import {
  listKumikoGlyphIds,
  listSyncDirtyKumikoGlyphIds,
  loadKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import type { KumikoProjectRecord } from '@/lib/project/kumikoProjectTypes'

type TreeOids = ReadonlyMap<string, string>

export interface RemoteComparison {
  project: KumikoProjectRecord | undefined
  head: ContentHead
  remoteHeadSha: string
  mergeBaseSha: string | null
  entries: EntitySyncEntry[]
  baseOids: TreeOids
  headOids: TreeOids
  remoteOids: TreeOids
  // Unlisted files only our side changed. Never compared, but a merge keeps them.
  headLeftovers: TreeOids
  local: LocalChanges
}

export const findMergeBaseSha = async (
  worktree: GitWorktree,
  left: string | null,
  right: string
): Promise<string | null> => {
  if (!left || left === right) {
    return left
  }
  const bases = (await git.findMergeBase({
    fs: worktree.fs,
    dir: worktree.dir,
    oids: [left, right],
  })) as string[]
  return bases[0] ?? null
}

const libPathsOf = (project: KumikoProjectRecord | undefined) =>
  new Set(
    project
      ? listProjectUfoSources(project).map(
          (source) => `${source.relativePath}/lib.plist`
        )
      : []
  )

// A repo can hold other files called contents.plist.
const listingPathsOf = (project: KumikoProjectRecord | undefined) =>
  new Set(
    project
      ? listProjectUfoSources(project).flatMap((source) =>
          source.layers.map(
            (layer) => `${source.relativePath}/${layer.glyphDir}/contents.plist`
          )
        )
      : []
  )

const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)

const rawOid = (tree: ListedTree, path: string) =>
  tree.oids.get(path) ?? tree.leftovers.get(path)

const orUndefined = (oid: string | null | undefined) => oid ?? undefined

// A conflicting key falls to the remote unless the caller keeps the local side.
export const mergeLibBlobs = async (
  worktree: GitWorktree,
  oids: {
    base: string | null | undefined
    ours: string | null | undefined
    theirs: string | null | undefined
  },
  resolution: SyncConflictResolution = 'takeRemote',
  // Their names are what upstream says, whatever became of them here.
  glyphsBack: ReadonlySet<string> = new Set()
) => {
  const [formerBase, formerOurs, theirs] = await Promise.all([
    readPlistDict(worktree, orUndefined(oids.base)),
    readPlistDict(worktree, orUndefined(oids.ours)),
    readPlistDict(worktree, orUndefined(oids.theirs)),
  ])
  const base = withoutNames(formerBase, glyphsBack)
  const ours = withoutNames(formerOurs, glyphsBack)
  return resolution === 'keepLocal'
    ? mergeUfoLib(base, theirs, ours)
    : mergeUfoLib(base, ours, theirs)
}

// A file that was deleted here and is still upstream.
export const isGoneHere = (
  entry: EntitySyncEntry
): entry is EntitySyncEntry & { entity: { kind: 'glyph'; name: string } } =>
  entry.entity.kind === 'glyph' &&
  entry.localOid === null &&
  entry.remoteOid !== null

// The glyph that is back once this file is taken from the remote.
export const nameGoneHere = (entry: EntitySyncEntry) =>
  entry.renamedFrom ?? (isGoneHere(entry) ? entry.entity.name : undefined)

// Glyphs that were deleted or renamed here, of which some file is taken from
// the remote.
export const listGlyphsTakenBack = (
  entries: readonly EntitySyncEntry[],
  resolutions: Record<string, SyncConflictResolution>
) => {
  const liveNames = listLiveNames(entries)
  return new Set(
    entries.flatMap((entry) => {
      const { path, status, followsPath, returningName } = entry
      const name = returningName ?? nameGoneHere(entry)
      const decidingPath = status === 'conflict' ? path : followsPath
      const isTaken = decidingPath
        ? resolutions[decidingPath] === 'takeRemote'
        : returningName !== undefined
      return name !== undefined && isTaken && !liveNames.has(name) ? [name] : []
    })
  )
}

const listLiveNames = (entries: readonly EntitySyncEntry[]) =>
  new Set(
    entries.flatMap(({ entity, localOid, substitute }) =>
      entity.kind === 'glyph' && localOid !== null && !substitute
        ? [entity.name]
        : []
    )
  )

const markReturningGlyphs = (
  entries: readonly EntitySyncEntry[],
  formerTrees: readonly ListedTree[],
  remoteTree: ListedTree
) => {
  let liveNames: Set<string> | undefined
  let formerNames: Set<string> | undefined
  for (const entry of entries) {
    const name = remoteTree.nameByPath.get(entry.path)
    if (
      name === undefined ||
      entry.entity.kind !== 'glyph' ||
      entry.substitute ||
      entry.renamedFrom ||
      !['remoteAdded', 'remoteModified', 'conflict'].includes(entry.status) ||
      (entry.localOid !== null && entry.entity.name === name)
    ) {
      continue
    }
    liveNames ??= listLiveNames(entries)
    formerNames ??= new Set(
      formerTrees.flatMap(({ nameByPath }) => [...nameByPath.values()])
    )
    if (!liveNames.has(name) && formerNames.has(name)) {
      entry.returningName = name
    }
  }
}

// Only these files hold the comments of a glyph.
export const commentDirsOf = (project: KumikoProjectRecord | undefined) =>
  new Set(
    project
      ? listProjectUfoSources(project)
          .filter((source) => !isBraceUfo(source))
          .map((source) => {
            const { defaultLayer } = getUfoSource(project, source.ufoId, source)
            return `${source.relativePath}/${defaultLayer.glyphDir}/`
          })
      : []
  )

export const mergeGlyphBlobs = async (
  worktree: GitWorktree,
  oids: Record<'base' | 'sent' | 'ours' | 'theirs', string | null>,
  // Shared by all files: without it each one parses the whole pack index.
  cache: object
) => {
  const { base, sent, ours, theirs } = oids
  if (ours === null || theirs === null) return null
  const [baseText, sentText, ourText, theirText] = await Promise.all([
    base === null ? null : readText(worktree, base, cache),
    sent === null ? null : readText(worktree, sent, cache),
    readText(worktree, ours, cache),
    readText(worktree, theirs, cache),
  ])
  return mergeGlyphFiles({
    base: baseText,
    sent: sentText,
    ours: ourText,
    theirs: theirText,
  })
}

export const holdsComments = (
  commentDirs: ReadonlySet<string>,
  { path, substitute }: Pick<EntitySyncEntry, 'path' | 'substitute'>
) => !substitute && path.endsWith('.glif') && commentDirs.has(dirOf(path))

const NO_CHANGES: LocalChanges = {
  oids: new Map(),
  writtenPaths: [],
  excludedPaths: [],
  excludedGlyphIds: [],
  isProjectHeldBack: false,
  glyphIdByPath: new Map(),
  substitutePaths: new Set(),
  glyphIdsChangedElsewhere: new Set(),
  glyphRevisions: new Map(),
  projectRevision: null,
  sentMasters: { ufos: [], removedUfoIds: [] },
}

// Three-way comparison of the merge base, the project and a fetched commit.
// The project is the content head plus its unsent changes, so work that was
// sent but not merged yet counts as ours without being listed as unsent.
export const compareWithRemote = async (input: {
  worktree: GitWorktree
  projectId: string
  remoteHeadSha: string
}): Promise<RemoteComparison> => {
  const { worktree, projectId, remoteHeadSha } = input
  let project = await loadKumikoProjectRecord(projectId)
  const head = await resolveContentHead({ worktree, project, canFetch: true })
  // A rewritten history shares no commit with ours. Until something is sent the
  // import is still what both sides started from.
  const mergeBaseSha =
    (await findMergeBaseSha(worktree, head.sha, remoteHeadSha)) ??
    (head.sha && head.sha === project?.githubSource?.commitSha
      ? head.sha
      : null)
  const hasUnsentChanges =
    !head.isTrusted ||
    project?.syncDirty === 1 ||
    (project !== undefined && listNewMasterUfos(project).length > 0) ||
    (await listSyncDirtyKumikoGlyphIds(projectId)).length > 0

  // The usual case after a send: nothing unsent and nothing new upstream, so
  // the font is never walked just to rediscover that.
  if (!hasUnsentChanges && mergeBaseSha === remoteHeadSha) {
    const empty = new Map<string, string>()
    return {
      project,
      head,
      remoteHeadSha,
      mergeBaseSha,
      entries: [],
      baseOids: empty,
      headOids: empty,
      remoteOids: empty,
      headLeftovers: empty,
      local: NO_CHANGES,
    }
  }

  const ufoSources = project ? listProjectUfoSources(project) : []
  const readTree = async (sha: string | null) =>
    readListedTree(worktree, ufoSources, await readTreeOids(worktree, sha))
  const headTree = await readTree(head.sha)
  await refreshSubstitutes(worktree, projectId, headTree.oids)
  project = await loadKumikoProjectRecord(projectId)
  const baseTree =
    mergeBaseSha === head.sha ? headTree : await readTree(mergeBaseSha)
  // Names what both sides started from, as far as that is known.
  const formerTree = mergeBaseSha === null ? headTree : baseTree
  const remoteTree =
    remoteHeadSha === head.sha ? headTree : await readTree(remoteHeadSha)
  const headOids = headTree.oids
  const baseOids = baseTree.oids
  const remoteOids = remoteTree.oids
  const local = hasUnsentChanges
    ? await collectLocalChanges({
        worktree,
        projectId,
        head,
        headOids: new Map([...headOids, ...headTree.leftovers]),
      })
    : NO_CHANGES
  const listedNameOf = (path: string) =>
    local.glyphIdByPath.get(path) ??
    headTree.nameByPath.get(path) ??
    baseTree.nameByPath.get(path) ??
    remoteTree.nameByPath.get(path)
  const designspaceOid = remoteOids.get(
    project?.sourceData?.ufo?.designspacePath ?? ''
  )
  const substitutes = findProjectSubstitutes(
    project,
    await listKumikoGlyphIds(projectId),
    designspaceOid ? await readText(worktree, designspaceOid) : null
  )
  const substituteAt = (path: string) =>
    [headTree, baseTree, remoteTree]
      .map(({ nameByPath }) => nameByPath.get(path))
      .find((name) => name !== undefined && substitutes.isSubstitute(name)) ??
    (local.substitutePaths.has(path)
      ? path.slice(path.lastIndexOf('/') + 1)
      : undefined)
  const adapters = await buildProjectAdapters(projectId)
  const ownerOf = (path: string) => {
    for (const adapter of adapters) {
      const entity = adapter.entityOwning(path)
      if (entity) {
        const substitute = substituteAt(path)
        const glyphId =
          (substitute && substitutes.ownerOf(substitute)) ?? listedNameOf(path)
        return {
          adapter,
          substitute,
          entity:
            entity.kind === 'glyph' && glyphId
              ? { ...entity, name: glyphId }
              : entity,
        }
      }
    }
    return null
  }
  const libPaths = libPathsOf(project)
  const commentDirs = commentDirsOf(project)
  const blobCache = {}

  const entries: EntitySyncEntry[] = []
  for (const path of new Set([
    ...headOids.keys(),
    ...baseOids.keys(),
    ...remoteOids.keys(),
    ...local.oids.keys(),
  ])) {
    const owned = ownerOf(path)
    if (!owned) {
      continue
    }
    const { adapter: owner, entity, substitute } = owned
    const headOid = headOids.get(path) ?? null
    const remoteOid = remoteOids.get(path) ?? null
    const localOid = local.oids.has(path) ? local.oids.get(path)! : headOid
    // A squash merge puts our own content upstream without our commit.
    const baseOid =
      remoteOid === headOid ? headOid : (baseOids.get(path) ?? null)
    let keptDrawing: EntitySyncEntry['keptDrawing']
    let status = resolveEntityStatus({
      baseOid,
      localOid,
      remoteOid,
      mergePolicy: owner.mergePolicy(entity),
    })
    if (status === 'conflict' && libPaths.has(path)) {
      const merged = await mergeLibBlobs(worktree, {
        base: baseOid,
        ours: localOid,
        theirs: remoteOid,
      })
      if (merged.conflicts.length === 0) {
        status = 'remoteModified'
      }
    } else if (
      (status === 'conflict' ||
        // Our own work may be part of what is new there.
        (status === 'remoteModified' && localOid !== headOid)) &&
      holdsComments(commentDirs, { path, substitute })
    ) {
      const merged = await mergeGlyphBlobs(
        worktree,
        { base: baseOid, sent: headOid, ours: localOid, theirs: remoteOid },
        blobCache
      )
      if (merged?.drawing) {
        status = 'remoteModified'
        keptDrawing = merged.isTheirs(merged.drawing)
          ? undefined
          : merged.drawing
      }
    } else if (
      (status === 'localModified' || status === 'localDeleted') &&
      !local.oids.has(path)
    ) {
      status = 'unchanged'
    }
    // Editing one master writes the others anew, which is no change of ours.
    if (
      status === 'conflict' &&
      mergeBaseSha !== null &&
      path.endsWith('.glif') &&
      localOid &&
      remoteOid
    ) {
      const [ours, theirs, base] = await Promise.all(
        [localOid, remoteOid, baseOid].map((oid) =>
          oid === null ? null : readText(worktree, oid, blobCache)
        )
      )
      if (
        (base && isSameGlyphFile(ours!, base)) ||
        isSameGlyphFile(ours!, theirs!)
      ) {
        status = 'remoteModified'
      }
    }
    // Without a common commit a deletion cannot be dated, so it is asked about.
    if (
      status === 'remoteAdded' &&
      mergeBaseSha === null &&
      path.endsWith('.glif') &&
      owner.canRemovePath(path)
    ) {
      status = 'conflict'
    }
    const remoteName = remoteTree.nameByPath.get(path)
    const isRenamedHere =
      entity.kind === 'glyph' &&
      !substitute &&
      localOid !== null &&
      remoteName !== undefined &&
      remoteName !== entity.name &&
      remoteName === formerTree.nameByPath.get(path)
    entries.push({
      entity,
      path,
      status,
      baseOid,
      localOid,
      remoteOid,
      ...(substitute ? { substitute } : {}),
      ...(keptDrawing ? { keptDrawing } : {}),
      ...(isRenamedHere ? { renamedFrom: remoteName } : {}),
    })
  }

  // A glyph is deleted as a whole, so an edit to any of its files contests it.
  const liveNames = listLiveNames(entries)
  const editedGlyphs = new Set(
    entries
      .filter(
        (entry) =>
          entry.entity.kind === 'glyph' &&
          liveNames.has(entry.entity.name) &&
          (entry.status === 'localModified' ||
            entry.status === 'conflict' ||
            entry.keptDrawing !== undefined)
      )
      .map((entry) => (entry.entity.kind === 'glyph' ? entry.entity.name : ''))
  )
  // Where each glyph was before upstream moved it to the path in question.
  const entryByPath = new Map(entries.map((entry) => [entry.path, entry]))
  const formerPathByGlyph = new Map<string, string>()
  for (const { entity, path, substitute } of entries) {
    if (
      entity.kind === 'glyph' &&
      !substitute &&
      (local.glyphIdByPath.has(path) || headTree.nameByPath.has(path))
    ) {
      formerPathByGlyph.set(`${dirOf(path)}${entity.name}`, path)
    }
  }
  // Upstream still knows a glyph that was renamed here by its old name.
  const formerNameOf = ({ entity, path, localOid }: EntitySyncEntry) => {
    const name = baseTree.nameByPath.get(path)
    return entity.kind === 'glyph' && localOid !== null && name !== entity.name
      ? name
      : undefined
  }
  for (const entry of entries) {
    const name = entry.substitute ? undefined : formerNameOf(entry)
    const key = `${dirOf(entry.path)}${name}`
    if (name !== undefined && !formerPathByGlyph.has(key)) {
      formerPathByGlyph.set(key, entry.path)
    }
  }
  // The same new glyph from both sides, in files that are named differently.
  let formerGlyphs: Set<string> | undefined
  for (const { entity, path, status, remoteOid } of entries) {
    const name = remoteTree.nameByPath.get(path)
    if (
      mergeBaseSha === null ||
      name === undefined ||
      entity.kind !== 'glyph' ||
      (status !== 'conflict' && !status.startsWith('remote'))
    ) {
      continue
    }
    const key = `${dirOf(path)}${name}`
    const own = entryByPath.get(formerPathByGlyph.get(key) ?? path)
    if (
      !own ||
      own.path === path ||
      own.localOid === null ||
      own.localOid === remoteOid
    ) {
      continue
    }
    formerGlyphs ??= new Set(
      [...baseTree.nameByPath].map(([item, glyph]) => `${dirOf(item)}${glyph}`)
    )
    if (formerGlyphs.has(key)) {
      continue
    }
    own.status = 'conflict'
    delete own.keptDrawing
    if (entity.name !== name) {
      editedGlyphs.add(entity.name)
    }
  }
  const droppedNames = new Set<string>()
  for (const entry of entries) {
    if (entry.entity.kind !== 'glyph') {
      continue
    }
    const { name } = entry.entity
    const remoteName = remoteTree.nameByPath.get(entry.path)
    const isOtherGlyph =
      remoteName !== undefined && !entry.substitute && remoteName !== name
    const isLost =
      entry.status === 'remoteDeleted' ||
      (entry.status === 'remoteModified' && isOtherGlyph)
    if (isLost && editedGlyphs.has(name)) {
      entry.status = 'conflict'
      delete entry.keptDrawing
    }
    if (entry.status !== 'conflict') {
      continue
    }
    if (isOtherGlyph && remoteName !== entry.renamedFrom) {
      entry.upstreamName = remoteName
    }
    const formerName = entry.substitute ? undefined : formerNameOf(entry)
    if (formerName !== undefined && !entry.renamedFrom) {
      entry.formerName = formerName
    }
    if (entry.upstreamName || entry.remoteOid === null) {
      droppedNames.add(name)
    }
  }
  // Upstream dropped the glyph, so what only we have of it goes or stays with
  // the rest.
  if (droppedNames.size > 0) {
    for (const name of remoteTree.nameByPath.values()) {
      droppedNames.delete(name)
    }
    for (const entry of entries) {
      if (
        entry.entity.kind === 'glyph' &&
        droppedNames.has(entry.entity.name) &&
        entry.localOid !== null &&
        entry.remoteOid === null
      ) {
        entry.status = 'conflict'
      }
    }
  }

  const contestedSourceOf = (path: string) => {
    const seen = new Set<string>()
    for (let current = path; !seen.has(current); ) {
      seen.add(current)
      const name = remoteTree.nameByPath.get(current)
      const former =
        name !== undefined && formerPathByGlyph.get(`${dirOf(current)}${name}`)
      if (!former || former === current) {
        return undefined
      }
      if (entryByPath.get(former)?.status === 'conflict') {
        return former
      }
      current = former
    }
    return undefined
  }
  for (const entry of entries) {
    if (entry.status === 'remoteAdded' || entry.status === 'remoteModified') {
      const followsPath = contestedSourceOf(entry.path)
      if (followsPath) {
        entry.followsPath = followsPath
      }
    }
  }
  markReturningGlyphs(entries, [baseTree, headTree], remoteTree)

  return {
    project,
    head,
    remoteHeadSha,
    mergeBaseSha,
    entries,
    baseOids,
    headOids,
    remoteOids,
    headLeftovers: new Map(
      [...headTree.leftovers].filter(([path, oid]) => {
        const baseOid = rawOid(baseTree, path)
        return (
          oid !== baseOid &&
          rawOid(remoteTree, path) === baseOid &&
          !remoteOids.has(path)
        )
      })
    ),
    local,
  }
}

// The commit describing canonical content (unsent changes aside) once the
// remote has been taken in. A fast-forward needs no commit of its own.
export const createIncorporatedCommit = async (input: {
  worktree: GitWorktree
  comparison: RemoteComparison
  resolutions: Record<string, SyncConflictResolution>
  // Files that the project holds a merge of. It took the others as they are.
  mergedPaths?: ReadonlySet<string>
  message: string
  author: { name: string; email: string }
}): Promise<string> => {
  const { worktree, comparison } = input
  const entryByPath = new Map(
    comparison.entries.map((entry) => [entry.path, entry])
  )
  // One made for a conflict that is gone since then was not applied either.
  const resolutions = Object.fromEntries(
    Object.entries(input.resolutions).filter(
      ([path]) => entryByPath.get(path)?.status === 'conflict'
    )
  )
  const { head, mergeBaseSha, remoteHeadSha, project } = comparison
  if (!head.sha || mergeBaseSha === head.sha) {
    return remoteHeadSha
  }
  if (mergeBaseSha === remoteHeadSha) {
    return head.sha
  }

  const { baseOids, headOids, remoteOids } = comparison
  const keptWithConflict = new Set(
    comparison.entries
      .filter(
        ({ path, followsPath, upstreamName }) =>
          (followsPath && resolutions[followsPath] === 'keepLocal') ||
          (upstreamName && resolutions[path] === 'keepLocal')
      )
      .map((entry) => entry.path)
  )
  const libPaths = libPathsOf(project)
  const ufoListingPaths = listingPathsOf(project)
  const glyphsBack = listGlyphsTakenBack(comparison.entries, resolutions)
  const blobCache = {}
  const textStyleOf = (path: string) =>
    project
      ? listProjectUfoSources(project).find((source) =>
          path.startsWith(`${source.relativePath}/`)
        )?.textStyle
      : null
  const changes = new Map<string, string | null>(comparison.headLeftovers)
  const listingPaths: string[] = []
  for (const path of new Set([...headOids.keys(), ...remoteOids.keys()])) {
    const headOid = headOids.get(path) ?? null
    const remoteOid = remoteOids.get(path) ?? null
    const baseOid = baseOids.get(path) ?? null
    if (
      ufoListingPaths.has(path) &&
      headOid !== null &&
      remoteOid !== null &&
      headOid !== remoteOid
    ) {
      listingPaths.push(path)
      continue
    }
    if (keptWithConflict.has(path)) {
      changes.set(path, headOid)
      continue
    }
    if (
      headOid !== null &&
      remoteOid === null &&
      resolutions[path] === 'keepLocal'
    ) {
      changes.set(path, headOid)
      continue
    }
    if (headOid === remoteOid || headOid === baseOid) {
      continue
    }
    const regainsNames =
      libPaths.has(path) && glyphsBack.size > 0 && remoteOid !== null
    if (remoteOid === baseOid && !regainsNames) {
      if (resolutions[path] !== 'takeRemote') changes.set(path, headOid)
      continue
    }
    if (libPaths.has(path) && headOid !== null && remoteOid !== null) {
      const { value } = await mergeLibBlobs(
        worktree,
        { base: baseOid, ours: headOid, theirs: remoteOid },
        resolutions[path],
        glyphsBack
      )
      changes.set(
        path,
        await writeTextBlob(
          worktree,
          serializeXmlPlist(value, textStyleOf(path))
        )
      )
      continue
    }
    const merged = input.mergedPaths?.has(path)
      ? await mergeGlyphBlobs(
          worktree,
          { base: baseOid, sent: headOid, ours: headOid, theirs: remoteOid },
          blobCache
        )
      : null
    if (merged) {
      changes.set(
        path,
        await writeTextBlob(
          worktree,
          merged.textFor(
            pickDrawing(merged, resolutions[path]),
            textStyleOf(path)
          )
        )
      )
      continue
    }
    if (resolutions[path] === 'keepLocal') {
      changes.set(path, headOid)
    }
  }

  // Listings settle last: they follow whichever files survived above.
  for (const path of listingPaths) {
    const dir = dirOf(path)
    const [base, ours, theirs] = await Promise.all([
      readPlistDict(worktree, baseOids.get(path)),
      readPlistDict(worktree, headOids.get(path)),
      readPlistDict(worktree, remoteOids.get(path)),
    ])
    const merged = mergePlistDict(base, ours, theirs).value
    // A file is listed the way the side it was taken from lists it.
    const listingFor = (fileName: unknown) => {
      const filePath = `${dir}${String(fileName)}`
      if (changes.has(filePath)) {
        return changes.get(filePath) === null ? {} : ours
      }
      if (remoteOids.has(filePath)) {
        return remoteOids.get(filePath) === headOids.get(filePath)
          ? merged
          : theirs
      }
      return headOids.has(filePath) || baseOids.has(filePath) ? {} : merged
    }
    const value = Object.fromEntries(
      Object.entries(merged).filter(
        ([name, fileName]) => listingFor(fileName)[name] === fileName
      )
    )
    for (const side of [theirs, ours]) {
      for (const [name, fileName] of Object.entries(side)) {
        if (!(name in value) && listingFor(fileName) === side) {
          value[name] = fileName
        }
      }
    }
    if (remoteOids.has(path) && isSamePlistValue(value, theirs)) {
      continue
    }
    changes.set(
      path,
      await writeTextBlob(worktree, serializeXmlPlist(value, textStyleOf(path)))
    )
  }

  const { commit } = await git.readCommit({
    fs: worktree.fs,
    dir: worktree.dir,
    oid: remoteHeadSha,
  })
  return git.commit({
    fs: worktree.fs,
    dir: worktree.dir,
    message: input.message,
    author: input.author,
    tree: await writeTreeFrom(worktree, commit.tree, changes),
    parent: [head.sha, remoteHeadSha],
    noUpdateBranch: true,
  })
}
