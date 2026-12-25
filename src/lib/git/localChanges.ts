import {
  describeDesignspaceAxes,
  withAxisNames,
} from '@/lib/fontFormats/designspaceAxisNames'
import '@/lib/git/nodeGlobals'
import git from 'isomorphic-git'
import {
  designspaceToExportInstances,
  designspaceToFontAxes,
  parseDesignspace,
  serializeDesignspace,
  type Designspace,
} from '@/lib/fontFormats/designspace'
import {
  buildMultiMasterFontData,
  buildUfoFontLevelFontData,
  parseUfoMetadataFiles,
} from '@/lib/fontFormats/ufoFormat'
import {
  listSkipped,
  pickSkippedChanges,
  readSkippedGlyphs,
  SKIP_EXPORT_KEY,
} from '@/lib/fontFormats/skippedGlyphs'
import { UFO_FONT_LEVEL_FILE_NAMES } from '@/lib/fontFormats/ufoFileNames'
import { buildUfoLibFromFontData } from '@/lib/fontFormats/fontInfoSettings'
import { parseXmlPlist, serializeXmlPlist } from '@/lib/fontFormats/ufoPlist'
import {
  listUfoTreePaths,
  materializeUfoTree,
} from '@/lib/fontFormats/ufoMaterialize'
import type { FontAxis } from '@/domain'
import { writeTextBlob } from '@/lib/git/commitTree'
import { hasOpenPull, type ContentHead } from '@/lib/git/contentHead'
import { ExpectedSyncError } from '@/lib/git/remoteErrors'
import {
  asPlistDict,
  canonicalJson,
  hasReordered,
  isSamePlistValue,
  mergePlistDict,
  mergeUfoLib,
  withoutGlyphNames,
} from '@/lib/git/derivedPlistMerge'
import {
  buildProjectAdapters,
  listProjectedLayers,
} from '@/lib/git/projectAdapters'
import { findSubstitutes } from '@/lib/fontFormats/designspaceSubstitutes'
import { matchDesignspaceSources } from '@/lib/fontFormats/designspaceSources'
import { hashString } from '@/lib/hash'
import type { KumikoProjectRecord } from '@/lib/project/kumikoProjectTypes'
import type { GitWorktree } from '@/lib/git/worktree'
import {
  buildKumikoUfoExportManifest,
  type KumikoUfoExportManifest,
  type KumikoUfoExportManifestUfo,
} from '@/lib/github/sync/ufoExportManifest'
import {
  findAddedMaster,
  listDeletedMasterUfos,
  listNewMasterUfos,
  type SentMasters,
} from '@/lib/github/sync/ufoExportSources'
import {
  listKumikoGlyphIds,
  listSyncDirtyKumikoGlyphIds,
  loadKumikoGlyphRecords,
  loadKumikoProjectRecord,
  makeKumikoGlyphKey,
  patchKumikoProjectData,
} from '@/lib/project/kumikoProjectPersistence'

// Every draft save stamps the project, so only its content tells whether it
// changed.
export const projectRevisionOf = (project: KumikoProjectRecord) =>
  hashString(
    canonicalJson({
      ...project,
      updatedAt: 0,
      syncDirty: 0,
      exportDirty: 0,
    })
  )

export interface LocalChanges {
  // Paths whose content differs from the head: blob OID, or null once deleted.
  oids: Map<string, string | null>
  writtenPaths: string[]
  excludedPaths: string[]
  excludedGlyphIds: string[]
  // Held back in a way no unsent glyph record stands for.
  isProjectHeldBack: boolean
  // File stems are escaped (uni4E_00), so only this maps a new file to its glyph.
  glyphIdByPath: Map<string, string>
  // Those that hold a substitute of the glyph and not the glyph itself.
  substitutePaths: Set<string>
  // Unsent glyphs with a change that no .glif of theirs shows: the limits of a
  // bracket layer are in the designspace, production names in the lib.
  glyphIdsChangedElsewhere: Set<string>
  // What was read, so a later edit is not mistaken for what was sent.
  glyphRevisions: Map<string, number>
  projectRevision: string | null
  sentMasters: SentMasters
}

export const readText = async (
  worktree: GitWorktree,
  oid: string,
  cache?: object
) =>
  new TextDecoder().decode(
    (await git.readBlob({ fs: worktree.fs, dir: worktree.dir, oid, cache }))
      .blob
  )

export const isSameFontPlist = (
  project: KumikoProjectRecord | null | undefined,
  path: string,
  ours: Record<string, unknown>,
  theirs: Record<string, unknown>
) => {
  // The writer makes up a family name where a project has none.
  if (
    path.endsWith('/fontinfo.plist') &&
    !project?.fontInfo?.familyName &&
    !('familyName' in theirs)
  ) {
    return isSamePlistValue(
      Object.fromEntries(
        Object.entries(ours).filter(([key]) => key !== 'familyName')
      ),
      theirs
    )
  }
  return isSamePlistValue(ours, theirs)
}

const isBlankFile = async (worktree: GitWorktree, oid: string) =>
  (await readText(worktree, oid)).trim() === ''

export const readPlist = async (worktree: GitWorktree, oid: string) =>
  parseXmlPlist(await readText(worktree, oid))

export const readPlistDict = async (
  worktree: GitWorktree,
  oid: string | undefined
) => (oid ? asPlistDict(await readPlist(worktree, oid)) : {})

// What exporting an untouched designspace gives, so defaults it fills in and
// parts it cannot hold do not count as edits.
const asKumikoWritesIt = (text: string, path: string) => {
  const parsed = parseDesignspace(text, path)
  return parseDesignspace(
    serializeDesignspace(
      designspaceToFontAxes(parsed),
      parsed.sources,
      parsed.rules,
      designspaceToExportInstances(parsed),
      undefined,
      parsed.lib
    ),
    path
  )
}

// Importing fills in settings the files never had. Those are no edit, so they
// do not belong in a commit until the user changes one.
const readImportedLib = async (
  worktree: GitWorktree,
  projectId: string,
  manifest: KumikoUfoExportManifest,
  headOids: ReadonlyMap<string, string>
) => {
  const records = []
  for (const { metadata } of manifest.ufos) {
    const { relativePath, ufoId } = metadata
    const files: Record<string, string> = {}
    for (const name of UFO_FONT_LEVEL_FILE_NAMES) {
      const oid = headOids.get(`${relativePath}/${name}`)
      if (oid) {
        files[name] = await readText(worktree, oid)
      }
    }
    const ufo = { ufoId, relativePath, files }
    records.push(
      parseUfoMetadataFiles({ projectId, ufo, updatedAt: 0 }).metadata
    )
  }
  const path = manifest.designspace?.relativePath
  const oid = path && headOids.get(path)
  const fontData =
    path && oid
      ? buildMultiMasterFontData(
          records,
          [],
          parseDesignspace(await readText(worktree, oid), path),
          path
        )
      : buildUfoFontLevelFontData(records[0]!)
  return asPlistDict(
    parseXmlPlist(serializeXmlPlist(buildUfoLibFromFontData(fontData)))
  )
}

const asNames = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []

// Projects saved before background file names were kept find them in HEAD.
const withBackgroundNames = async <T extends KumikoProjectRecord | undefined>(
  worktree: GitWorktree,
  project: T,
  headOids: ReadonlyMap<string, string>
): Promise<T> => {
  const ufo = project?.sourceData?.ufo
  if (
    !project ||
    headOids.size === 0 ||
    !ufo?.ufos?.some((source) => !source.backgroundContents)
  ) {
    return project
  }
  const ufos = await Promise.all(
    ufo.ufos.map(async (source) => {
      if (source.backgroundContents) {
        return source
      }
      const backgroundContents: Record<string, Record<string, string>> = {}
      for (const layer of listProjectedLayers(source)) {
        const oid = headOids.get(
          `${source.relativePath}/${layer.glyphDir}/contents.plist`
        )
        if (oid && layer.layerId !== source.defaultLayerId) {
          backgroundContents[layer.glyphDir] = (await readPlistDict(
            worktree,
            oid
          )) as Record<string, string>
        }
      }
      return { ...source, backgroundContents }
    })
  )
  return {
    ...project,
    sourceData: { ...project.sourceData, ufo: { ...ufo, ufos } },
  }
}

// Older versions read a discrete axis as one from 0 to 0. Sending that would
// delete its values.
const withDiscreteAxes = async <T extends KumikoProjectRecord | undefined>(
  worktree: GitWorktree,
  project: T,
  headOids: ReadonlyMap<string, string>
): Promise<T> => {
  const isMisread = ({ values, minValue, maxValue }: FontAxis) =>
    !values?.length && minValue === 0 && maxValue === 0
  const path = project?.sourceData?.ufo?.designspacePath
  const oid = path && headOids.get(path)
  if (!project?.axes?.axes.some(isMisread) || !oid) {
    return project
  }
  const headAxes =
    designspaceToFontAxes(parseDesignspace(await readText(worktree, oid), path))
      ?.axes ?? []
  return {
    ...project,
    axes: {
      ...project.axes,
      axes: project.axes.axes.map((axis) => {
        const inHead =
          headAxes.find(({ tag }) => tag === axis.tag) ??
          headAxes.find(({ name }) => name === axis.name)
        return isMisread(axis) && inHead?.values?.length
          ? {
              ...axis,
              minValue: inHead.minValue,
              maxValue: inHead.maxValue,
              values: inHead.values,
            }
          : axis
      }),
    },
  }
}

const withDesignspaceLib = async <T extends KumikoProjectRecord | undefined>(
  worktree: GitWorktree,
  project: T,
  headOids: ReadonlyMap<string, string>
): Promise<T> => {
  const ufo = project?.sourceData?.ufo
  const path = ufo?.designspacePath
  const oid = path && headOids.get(path)
  if (!project || !ufo?.designspace || ufo.designspace.lib || !oid) {
    return project
  }
  const { lib } = parseDesignspace(await readText(worktree, oid), path)
  if (!lib) return project
  const completed = { ...ufo, designspace: { ...ufo.designspace, lib } }
  return {
    ...project,
    sourceData: {
      ...project.sourceData,
      ufo: {
        ...completed,
        // The glyphs were told apart by another list.
        areSkippedGlyphsRead:
          ufo.areSkippedGlyphsRead &&
          isSamePlistValue(
            readSkippedGlyphs(ufo).sort(),
            readSkippedGlyphs(completed).sort()
          ),
      },
    },
  }
}

// What older versions did not store.
export const completeFromHead = async <
  T extends KumikoProjectRecord | undefined,
>(
  worktree: GitWorktree,
  project: T,
  headOids: ReadonlyMap<string, string>
): Promise<T> =>
  withDesignspaceLib(
    worktree,
    await withDiscreteAxes(
      worktree,
      await withBackgroundNames(worktree, project, headOids),
      headOids
    ),
    headOids
  )

// Rules are taken from HEAD, so a send changes only those of edited glyphs.
// Older versions also took the file of a substitute for that of its glyph.
export const refreshSubstitutes = async (
  worktree: GitWorktree,
  projectId: string,
  headOids: ReadonlyMap<string, string>
) => {
  const project = await loadKumikoProjectRecord(projectId)
  const ufo = project?.sourceData?.ufo
  const path = ufo?.designspacePath
  const oid = path && headOids.get(path)
  if (!project || !ufo?.ufos || !ufo.designspace || !path || !oid) {
    return
  }
  const { axes, rules = [] } = parseDesignspace(
    await readText(worktree, oid),
    path
  )
  const isPullOpen = await hasOpenPull(worktree)
  const isSameRules =
    JSON.stringify([axes, rules]) ===
    JSON.stringify([ufo.designspace.axes, ufo.designspace.rules ?? []])
  const glyphIds = await listKumikoGlyphIds(projectId)
  const { names } = findSubstitutes(rules, (name) => glyphIds.has(name))
  const fixesByUfoId = new Map<string, Record<string, string>>()
  for (const { ufoId, relativePath, contents, ...source } of ufo.ufos) {
    const dir = (
      source.layers.find(({ layerId }) => layerId === source.defaultLayerId) ??
      source.layers[0]
    )?.glyphDir
    const listing = (await readPlistDict(
      worktree,
      headOids.get(`${relativePath}/${dir}/contents.plist`)
    )) as Record<string, string>
    const nameByFile = new Map(
      Object.entries(listing).map(([name, file]) => [file, name])
    )
    // Halfway through a pull the project is ahead of HEAD, not mixed up.
    const mixedUp = Object.keys(isPullOpen ? {} : contents).flatMap((name) => {
      const actual = nameByFile.get(contents[name]!)
      return listing[name] && actual && actual !== name ? [name] : []
    })
    const fixes = Object.fromEntries(
      [...new Set([...names, ...mixedUp])].flatMap((name) =>
        listing[name] && listing[name] !== contents[name]
          ? [[name, listing[name]]]
          : []
      )
    )
    // A glyph kept against upstream still holds its file here.
    const heldFiles = new Set(
      Object.entries(contents).flatMap(([name, file]) =>
        fixes[name] ? [] : [file]
      )
    )
    let held: string | undefined
    while ((held = Object.keys(fixes).find((x) => heldFiles.has(fixes[x]!)))) {
      if (contents[held]) heldFiles.add(contents[held]!)
      delete fixes[held]
    }
    if (Object.keys(fixes).length > 0) {
      fixesByUfoId.set(ufoId, fixes)
    }
  }
  if (isSameRules && fixesByUfoId.size === 0) {
    return
  }
  await patchKumikoProjectData({
    projectId,
    updateProject: (current) => {
      const record = current ?? project
      const stored = record.sourceData?.ufo
      return {
        ...record,
        sourceData: {
          ...record.sourceData,
          ufo: stored && {
            ...stored,
            designspace: stored.designspace && {
              ...withAxisNames(
                stored.designspace,
                describeDesignspaceAxes(axes)
              ),
              axes,
              rules,
            },
            ufos: stored.ufos?.map((source) => ({
              ...source,
              contents: {
                ...source.contents,
                ...fixesByUfoId.get(source.ufoId),
              },
            })),
          },
        },
      }
    },
  })
}

// Older versions wrote one of their own without the glyphs left out.
const isSameDesignspace = (
  { project }: KumikoUfoExportManifest,
  ours: Designspace,
  theirs: Designspace
) =>
  isSamePlistValue(
    project.sourceData?.ufo?.designspace || theirs.lib
      ? ours
      : { ...ours, lib: undefined },
    theirs
  )

// One that others added is unknown here, and writing ours would undo it.
const assertDesignspaceIsOurs = async (
  worktree: GitWorktree,
  manifest: KumikoUfoExportManifest,
  headOids: ReadonlyMap<string, string>
) => {
  const { designspacePath, ufos } = manifest.project.sourceData?.ufo ?? {}
  if (!ufos?.length || designspacePath || !manifest.designspace) {
    return
  }
  for (const [path, oid] of headOids) {
    if (!path.endsWith('.designspace')) continue
    const theirs = parseDesignspace(await readText(worktree, oid), path)
    if (
      matchDesignspaceSources(theirs, ufos, path).length > 0 &&
      !isSameDesignspace(
        manifest,
        parseDesignspace(manifest.designspace.text, path),
        theirs
      )
    ) {
      throw new ExpectedSyncError(
        `儲存庫裡已經有「${path}」，但這個專案還沒有它的內容，現在送出新增的 master 會蓋掉它。請重新匯入這個專案；還沒送出的修改請先匯出備份。`
      )
    }
  }
}

// The unsent part of the project, as the exact edits a commit on top of the
// head would make. The report and the commit both read this, so what the user
// is shown is what gets sent.
export const collectLocalChanges = async (input: {
  worktree: GitWorktree
  projectId: string
  head: ContentHead
  headOids: ReadonlyMap<string, string>
  excludePaths?: readonly string[]
  excludeGlyphIds?: readonly string[]
  // Unsent glyphs the user was shown. One that turned up later is held back.
  reviewedGlyphIds?: readonly string[]
}): Promise<LocalChanges> => {
  const { worktree, projectId, headOids: treeOids } = input
  // Read before anything is serialized: an edit landing in between then counts
  // as newer than this send, never as part of it.
  const dirtyGlyphIds = new Set(await listSyncDirtyKumikoGlyphIds(projectId))
  const glyphRevisions = new Map(
    (
      await loadKumikoGlyphRecords(
        [...dirtyGlyphIds].map((id) => makeKumikoGlyphKey(projectId, id))
      )
    ).map((glyph) => [glyph.glyphId, glyph.updatedAt])
  )
  const storedProject = await loadKumikoProjectRecord(projectId)
  const project = await completeFromHead(worktree, storedProject, treeOids)
  const excluded = new Set(input.excludePaths ?? [])
  const excludedGlyphIds = new Set(input.excludeGlyphIds ?? [])
  if (input.reviewedGlyphIds) {
    const reviewed = new Set(input.reviewedGlyphIds)
    for (const glyphId of dirtyGlyphIds) {
      if (!reviewed.has(glyphId)) {
        excludedGlyphIds.add(glyphId)
      }
    }
  }
  const buildManifest = () =>
    buildKumikoUfoExportManifest(projectId, project, {
      editedGlyphIds: new Set(
        [...dirtyGlyphIds].filter((id) => !excludedGlyphIds.has(id))
      ),
      heldBackGlyphIds: excludedGlyphIds,
    })
  let manifest = await buildManifest()
  // Rules and the files they need are only sent together.
  const hasExcludedFile = (glyphId: string) =>
    manifest.ufos.some(({ metadata, defaultLayer, contents, extraGlyphs }) =>
      [
        contents[glyphId],
        ...(extraGlyphs ?? []).flatMap((extra) =>
          extra.glyphId === glyphId ? [extra.fileName] : []
        ),
      ].some((fileName) =>
        excluded.has(
          `${metadata.relativePath}/${defaultLayer.glyphDir}/${fileName}`
        )
      )
    )
  const { changedGlyphIds } = manifest.substitutes
  const splitGlyphIds = [
    ...[...changedGlyphIds].filter(
      (glyphId) =>
        excluded.has(manifest.designspace?.relativePath ?? '') ||
        hasExcludedFile(glyphId)
    ),
    // The designspace also lists the glyphs that are not exported.
    ...[...manifest.skipped.added, ...manifest.skipped.removed].filter(
      (name) =>
        hasExcludedFile(name) ||
        manifest.ufos.some(({ source, metadata, defaultLayer }) =>
          excluded.has(
            `${metadata.relativePath}/${defaultLayer.glyphDir}/${source.contents[name]}`
          )
        )
    ),
  ]
  if (splitGlyphIds.length > 0) {
    splitGlyphIds.forEach((glyphId) => excludedGlyphIds.add(glyphId))
    manifest = await buildManifest()
  }
  const { ownerByName, usedNames } = manifest.substitutes
  if (manifest.hasMisplacedOutlines) {
    throw new ExpectedSyncError(
      '舊版 Kumiko 更新這個專案時，把部分外框放錯了 master，現在送出會蓋掉儲存庫裡的內容。請重新匯入這個專案；還沒送出的修改請先匯出備份。'
    )
  }
  await assertDesignspaceIsOurs(worktree, manifest, treeOids)
  // Whatever is where a new master goes has nothing to do with it.
  const newUfoDirs = listNewMasterUfos(manifest.project).map(
    ({ relativePath }) => `${relativePath}/`
  )
  const isInNewUfo = (path: string) =>
    newUfoDirs.some((dir) => path.startsWith(dir))
  const headOids =
    newUfoDirs.length > 0
      ? new Map([...treeOids].filter(([path]) => !isInNewUfo(path)))
      : treeOids
  const adapters = await buildProjectAdapters(projectId, project)
  const scope = input.head.isTrusted ? 'dirty' : 'all'
  const oids = new Map<string, string | null>()
  const derivedTexts = new Map<string, string>()
  const libPaths = new Set(
    manifest.ufos.map((ufo) => `${ufo.metadata.relativePath}/lib.plist`)
  )

  const glyphIdByPath = new Map<string, string>()
  const substitutePaths = new Set<string>()
  for (const ufo of manifest.ufos) {
    for (const layer of listProjectedLayers(ufo.source)) {
      const dir = `${ufo.metadata.relativePath}/${layer.glyphDir}`
      for (const glyphId of ufo.glyphIds) {
        const fileName = ufo.contentsByDir[layer.glyphDir]?.[glyphId]
        if (fileName) {
          glyphIdByPath.set(`${dir}/${fileName}`, glyphId)
        }
      }
      for (const extra of ufo.extraGlyphs ?? []) {
        glyphIdByPath.set(`${dir}/${extra.fileName}`, extra.glyphId)
        substitutePaths.add(`${dir}/${extra.fileName}`)
      }
    }
  }

  const isUfoInHead = (ufo: KumikoUfoExportManifestUfo) =>
    headOids.has(
      `${ufo.metadata.relativePath}/${ufo.defaultLayer.glyphDir}/contents.plist`
    )

  const missing = new Map(
    manifest.ufos.flatMap((ufo) => {
      if (!findAddedMaster(manifest.project, ufo.metadata.ufoId)) return []
      const dir = `${ufo.metadata.relativePath}/${ufo.defaultLayer.glyphDir}`
      const glyphIds = new Set(
        ufo.glyphIds.filter((id) => !headOids.has(`${dir}/${ufo.contents[id]}`))
      )
      const isUfo = !isUfoInHead(ufo)
      return isUfo || glyphIds.size > 0
        ? [[ufo.metadata.ufoId, { isUfo, glyphIds }] as const]
        : []
    })
  )

  // Rewriting a font-level file whose values are unchanged would only restyle
  // it, or bring back one that was removed upstream.
  const isSameFontFile = async (path: string, text: string) => {
    const headOid = headOids.get(path)
    if (path === manifest.designspace?.relativePath) {
      return (
        headOid !== undefined &&
        isSameDesignspace(
          manifest,
          parseDesignspace(text, path),
          asKumikoWritesIt(await readText(worktree, headOid), path)
        )
      )
    }
    const ufo = manifest.ufos.find((item) =>
      path.startsWith(`${item.metadata.relativePath}/`)
    )
    const name = path.slice(path.lastIndexOf('/') + 1)
    if (!ufo || !name.endsWith('.plist')) {
      return false
    }
    const isExistingUfo = isUfoInHead(ufo)
    // Kumiko never edits these two, so a difference is always someone else's.
    if (name === 'metainfo.plist' || name === 'layercontents.plist') {
      return isExistingUfo
    }
    const value = asPlistDict(parseXmlPlist(text))
    return headOid
      ? isSameFontPlist(
          manifest.project,
          path,
          value,
          await readPlistDict(worktree, headOid)
        )
      : isExistingUfo && Object.keys(value).length === 0
  }

  const materializedPaths = new Set<string>()
  for await (const file of materializeUfoTree({
    projectId,
    scope,
    manifest,
    missing,
  })) {
    materializedPaths.add(file.path)
    if (file.path.endsWith('/contents.plist') || libPaths.has(file.path)) {
      derivedTexts.set(file.path, file.text)
      continue
    }
    const { oid } = await git.hashBlob({ object: file.text })
    if (
      headOids.get(file.path) !== oid &&
      !(
        file.entity.kind === 'font' &&
        (await isSameFontFile(file.path, file.text))
      )
    ) {
      oids.set(file.path, await writeTextBlob(worktree, file.text))
    }
  }

  const expected = new Set(await listUfoTreePaths(projectId, manifest))
  // Without a trusted head the project's own file list may have forgotten a
  // deletion, so the listing it was imported from has to stand in for it.
  const listedInHead = new Set<string>()
  const neededSubstitutes = new Set<string>()
  for (const ufo of manifest.ufos) {
    const liveGlyphIds = new Set(ufo.glyphIds)
    for (const layer of listProjectedLayers(ufo.source)) {
      const dir = `${ufo.metadata.relativePath}/${layer.glyphDir}`
      const listing = await readPlistDict(
        worktree,
        headOids.get(`${dir}/contents.plist`)
      )
      // A file of a glyph that is not drawn here is for somebody else to judge,
      // also where only our own listing still names it.
      const listedFiles = new Set(Object.values(listing))
      const known =
        layer.layerId === ufo.defaultLayer.layerId
          ? ufo.source.contents
          : ufo.source.backgroundContents?.[layer.glyphDir]
      for (const glyphId of ufo.undrawnGlyphIds) {
        const former = known?.[glyphId]
        const fileName =
          listing[glyphId] ??
          (former && !listedFiles.has(former) ? former : undefined)
        if (fileName) {
          expected.add(`${dir}/${String(fileName)}`)
        }
      }
      for (const [name, fileName] of Object.entries(listing)) {
        const path = `${dir}/${String(fileName)}`
        const owner = ownerByName.get(name)
        if (owner !== undefined) {
          glyphIdByPath.set(path, owner)
          substitutePaths.add(path)
          ;(usedNames.has(name) ? neededSubstitutes : listedInHead).add(path)
          continue
        }
        // HEAD may file a glyph, or its background, under another name.
        if (!glyphIdByPath.has(path)) {
          glyphIdByPath.set(path, name)
        }
        if (
          !input.head.isTrusted ||
          dirtyGlyphIds.has(name) ||
          (name in ufo.source.contents && !liveGlyphIds.has(name))
        ) {
          listedInHead.add(path)
        }
      }
    }
  }
  const isFontLevelDirty =
    manifest.project.syncDirty === 1 || !input.head.isTrusted
  for (const [path, oid] of headOids) {
    if (
      expected.has(path) ||
      neededSubstitutes.has(path) ||
      !(
        listedInHead.has(path) ||
        adapters.some((adapter) => adapter.canRemovePath(path))
      )
    ) {
      continue
    }
    if (
      !path.endsWith('.glif') &&
      (!isFontLevelDirty || (await isBlankFile(worktree, oid)))
    ) {
      continue
    }
    materializedPaths.add(path)
    oids.set(path, null)
  }

  const glyphNameOf = (path: string) => {
    const known = glyphIdByPath.get(path)
    if (known) {
      return known
    }
    for (const adapter of adapters) {
      const entity = adapter.entityOwning(path)
      if (entity?.kind === 'glyph') {
        return entity.name
      }
    }
    return null
  }
  // Only paths this send would have touched count as held back.
  const excludedPaths: string[] = []
  const heldBackNames = new Set(excludedGlyphIds)
  for (const path of materializedPaths) {
    const glyphName = glyphNameOf(path)
    if (
      !excluded.has(path) &&
      !(glyphName !== null && excludedGlyphIds.has(glyphName))
    ) {
      continue
    }
    if (path.endsWith('/contents.plist')) {
      continue
    }
    excludedPaths.push(path)
    oids.delete(path)
    if (glyphName !== null) {
      heldBackNames.add(glyphName)
    }
  }
  // The designspace may not list a file that is gone.
  const removedUfos = excluded.has(manifest.designspace?.relativePath ?? '')
    ? []
    : listDeletedMasterUfos(manifest.project)
  for (const path of headOids.keys()) {
    if (
      removedUfos.some(({ relativePath }) =>
        path.startsWith(`${relativePath}/`)
      )
    ) {
      oids.set(path, null)
    }
  }
  const existsAfter = (path: string) =>
    oids.has(path) ? oids.get(path) !== null : headOids.has(path)
  const setDerived = async (
    path: string,
    before: Record<string, unknown>,
    after: Record<string, unknown>,
    ufo: KumikoUfoExportManifestUfo
  ) => {
    if (headOids.has(path) && isSamePlistValue(before, after)) {
      return
    }
    const oid = await writeTextBlob(
      worktree,
      serializeXmlPlist(after, ufo.metadata.textStyle)
    )
    if (headOids.get(path) !== oid) {
      oids.set(path, oid)
    }
  }

  const namesInHead = new Set<string>()
  let isNameHeldBack = false
  const glyphIdsChangedElsewhere = new Set(manifest.substitutes.changedGlyphIds)
  let imported: Record<string, unknown> | null = null
  for (const ufo of manifest.ufos) {
    const ufoDir = ufo.metadata.relativePath
    let defaultContents: Record<string, unknown> = {}
    const unlistedNames: string[] = []

    for (const layer of ufo.metadata.layers) {
      const layerDir = `${ufoDir}/${layer.glyphDir}`
      const path = `${layerDir}/contents.plist`
      const text = derivedTexts.get(path)
      if (
        text === undefined ||
        (headOids.has(path) && !listProjectedLayers(ufo.source).includes(layer))
      ) {
        continue
      }
      const before = await readPlistDict(worktree, headOids.get(path))
      // The listing follows the files this commit ends up with, so a held-back
      // glyph or one Kumiko does not know is never listed wrongly.
      const local = Object.entries(asPlistDict(parseXmlPlist(text)))
      // A renamed glyph can keep its file, which then has one name, not two.
      const localNameByFile = new Map(
        local
          .filter(([, fileName]) => oids.has(`${layerDir}/${fileName}`))
          .map(([name, fileName]) => [fileName, name])
      )
      const desired: Record<string, unknown> = Object.fromEntries(
        Object.entries(before).filter(
          ([name, fileName]) =>
            oids.get(`${layerDir}/${fileName}`) !== null &&
            (localNameByFile.get(fileName) ?? name) === name
        )
      )
      const listedFiles = new Set(Object.values(desired))
      for (const [name, fileName] of local) {
        // A held-back rename leaves the file, and so its old name, in place.
        if (
          existsAfter(`${layerDir}/${fileName}`) &&
          (oids.has(`${layerDir}/${fileName}`) || !listedFiles.has(fileName))
        ) {
          desired[name] = fileName
        }
      }
      const { value } = mergePlistDict(before, desired, before)
      if (layer.layerId === ufo.defaultLayer.layerId) {
        defaultContents = value
        Object.keys(before).forEach((name) => namesInHead.add(name))
        unlistedNames.push(
          ...Object.keys(before).filter((name) => !(name in value))
        )
      }
      await setDerived(path, before, value, ufo)
    }

    const libPath = `${ufoDir}/lib.plist`
    const libText = derivedTexts.get(libPath)
    if (libText === undefined || excludedPaths.includes(libPath)) {
      continue
    }
    const before = await readPlistDict(worktree, headOids.get(libPath))
    const local = asPlistDict(parseXmlPlist(libText))
    // Removed upstream: only settings changed since then bring it back.
    if (
      !headOids.has(libPath) &&
      isUfoInHead(ufo) &&
      isSamePlistValue(
        withoutGlyphNames(local),
        withoutGlyphNames(
          asPlistDict(
            parseXmlPlist(serializeXmlPlist(ufo.source.libExtra ?? {}))
          )
        )
      )
    ) {
      continue
    }
    if (isUfoInHead(ufo)) {
      imported ??= await readImportedLib(
        worktree,
        projectId,
        manifest,
        headOids
      )
      for (const key of Object.keys(local)) {
        if (!(key in before) && isSamePlistValue(local[key], imported[key])) {
          delete local[key]
        }
      }
    }
    const beforeOrder = asNames(before['public.glyphOrder'])
    const beforeOrderSet = new Set(beforeOrder)
    const localOrder = asNames(local['public.glyphOrder']).filter(
      (name) => beforeOrderSet.has(name) || name in defaultContents
    )
    const localOrderSet = new Set(localOrder)
    // Names Kumiko does not know but the tree still lists stay where they are.
    const knownOrder = beforeOrder.filter(
      (name) => localOrderSet.has(name) || !(name in defaultContents)
    )

    // A commit files new names by series while the project keeps them last, so
    // only a move since the last sync is the user's own reordering.
    const knownOrderSet = new Set(knownOrder)
    const syncedOrder = ufo.source.glyphOrder.filter((name) =>
      knownOrderSet.has(name)
    )
    const syncedOrderSet = new Set(syncedOrder)
    const baseOrder = hasReordered(syncedOrder, localOrder)
      ? knownOrder
      : [
          ...syncedOrder,
          ...knownOrder.filter(
            (name) => !syncedOrderSet.has(name) && !localOrderSet.has(name)
          ),
        ]

    const beforeNames = asPlistDict(before['public.postscriptNames'])
    const localNames = asPlistDict(local['public.postscriptNames'])
    const nextNames = { ...beforeNames }
    const touchedNames = input.head.isTrusted
      ? [...dirtyGlyphIds, ...unlistedNames]
      : [...Object.keys(localNames), ...unlistedNames]
    for (const name of touchedNames) {
      if (heldBackNames.has(name)) {
        isNameHeldBack ||= localNames[name] !== beforeNames[name]
        continue
      }
      // Not drawn in this master, and never named here.
      if (!(name in defaultContents) && !(name in beforeNames)) {
        continue
      }
      if (localNames[name] === undefined) {
        delete nextNames[name]
      } else {
        nextNames[name] = localNames[name]
      }
      if (dirtyGlyphIds.has(name) && nextNames[name] !== beforeNames[name]) {
        glyphIdsChangedElsewhere.add(name)
      }
    }

    const picked = pickSkippedChanges({
      inHead: listSkipped(before),
      here: listSkipped(local),
      skipped: manifest.skipped,
      touchedNames: input.head.isTrusted
        ? touchedNames
        : [
            ...touchedNames,
            ...(listSkipped(local) ?? []),
            ...manifest.skipped.removed,
          ],
      ownerByName,
      isHeldBack: (glyphId) => heldBackNames.has(glyphId),
      isNewFile: !isUfoInHead(ufo),
    })
    isNameHeldBack ||= picked.hasHeldBack
    picked.changedGlyphIds
      .filter((id) => dirtyGlyphIds.has(id))
      .forEach((id) => glyphIdsChangedElsewhere.add(id))
    local[SKIP_EXPORT_KEY] = picked.names

    const { value } = mergeUfoLib(
      { ...before, 'public.glyphOrder': baseOrder },
      {
        ...local,
        'public.glyphOrder': localOrder,
        'public.postscriptNames': nextNames,
      },
      before
    )
    await setDerived(libPath, before, value, ufo)
  }

  if (newUfoDirs.length > 0) {
    for (const [path, oid] of treeOids) {
      if (!isInNewUfo(path) || excludedPaths.includes(path)) continue
      if (!oids.has(path)) {
        oids.set(path, null)
      } else if (oids.get(path) === oid) {
        oids.delete(path)
      }
    }
  }

  const liveGlyphIds = new Set(manifest.ufos.flatMap((ufo) => ufo.glyphIds))
  return {
    oids,
    // A new, renamed or deleted glyph also changes the project's own lists.
    isProjectHeldBack:
      isNameHeldBack ||
      excludedPaths.some((path) => {
        const name = glyphNameOf(path)
        return (
          !input.head.isTrusted ||
          name === null ||
          !namesInHead.has(name) ||
          !liveGlyphIds.has(name)
        )
      }),
    writtenPaths: [...oids].flatMap(([path, oid]) =>
      oid === null ? [] : [path]
    ),
    excludedPaths,
    excludedGlyphIds: [...heldBackNames],
    glyphIdByPath,
    substitutePaths,
    glyphIdsChangedElsewhere,
    glyphRevisions,
    projectRevision: storedProject ? projectRevisionOf(storedProject) : null,
    sentMasters: {
      ufos: manifest.ufos.flatMap(({ source, designspaceSource }) =>
        (source.isAddedMaster || designspaceSource) &&
        !source.ufoId.startsWith('brace:')
          ? [{ source, designspaceSource }]
          : []
      ),
      removedUfoIds: removedUfos.map(({ ufoId }) => ufoId),
      designspacePath: manifest.designspace?.relativePath,
    },
  }
}
