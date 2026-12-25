import { hashString } from '@/lib/hash'
import { gitBlobShaFromText } from '@/lib/github/sync/gitBlobSha'
import type { ParsedUfoFolder } from '@/lib/fontFormats/ufoFormat'
import {
  buildBoundsResolver,
  glyphRecordToLayerContent,
  isUfoBackgroundLayer,
  buildUfoFontLevelFontData,
  buildWorkspaceFileMapFromEntries,
  parseGlifText,
  parseUfoMetadataFiles,
} from '@/lib/fontFormats/ufoFormat'
import { fetchGitHubArchiveSnapshot } from '@/lib/github/githubImport'
import type {
  ProjectSyncReport,
  SyncConflictResolution,
} from '@/lib/github/sync/types'
import {
  deleteKumikoGlyphRecordBatch,
  listKumikoGlyphIds,
  loadKumikoProjectRecord,
  listKumikoGlyphExportScanForProject,
  loadKumikoGlyphRecords,
  makeKumikoGlyphKey,
  saveKumikoGlyphRecordBatch,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import type {
  KumikoGlyphRecord,
  KumikoProjectRecord,
} from '@/lib/project/kumikoProjectTypes'
import {
  parseUfoKerning,
  parseVerticalKerningLib,
  relinkKerningPairs,
  ufoKerningGroupKeys,
} from '@/lib/fontFormats/ufoKerning'
import {
  KUMIKO_SETTINGS_LIB_KEY,
  KUMIKO_VERTICAL_KERNING_LIB_KEY,
} from '@/lib/fontFormats/fontInfoSettings'
import {
  designspaceToExportInstances,
  designspaceToFontAxes,
  parseDesignspace,
} from '@/lib/fontFormats/designspace'
import {
  readProjectDesignspace,
  withAxisNames,
} from '@/lib/fontFormats/designspaceAxisNames'
import {
  describeAxes,
  findRenamedAxes,
  renameLayerAxes,
  type RenamedAxes,
} from '@/font/renameAxes'
import { describeSubstitutions } from '@/lib/fontFormats/bracketAlternates'
import {
  findProjectSubstitutes,
  findSubstitutes,
} from '@/lib/fontFormats/designspaceSubstitutes'
import type { UfoGlyphRecord } from '@/lib/fontFormats/ufoTypes'
import { buildKerningGroupMaps } from '@/lib/kerning/resolveKerning'
import { findMasterOfUfo } from '@/font/fontGuidelines'
import { listSourcesWithKerning } from '@/font/layerSources'
import { readUfoFontGuidelines } from '@/lib/fontFormats/ufoGuidelines'
import {
  listSkippedInUfos,
  readSkippedGlyphs,
} from '@/lib/fontFormats/skippedGlyphs'
import { parseXmlPlist } from '@/lib/fontFormats/ufoPlist'
import {
  pullFontInfos,
  pullKerningGroups,
  type PulledFile,
} from '@/lib/github/sync/pulledMasters'
import { changeDraftsForProject, sameGitTarget } from '@/lib/git/collaboration'
import type { GlyphLayerData, KerningPair } from '@/domain'
import {
  glyphDataToKumikoGlyphRecord,
  kumikoGlyphRecordToGlyphData,
} from '@/lib/project/kumikoFontDataAdapter'
import {
  buildMergedUfoFontInfo,
  findLayerOfUfo,
  getCanonicalLayerIdForUfo,
  getDefaultUfoSource,
  getSourceUfoId,
  getUfoSource,
  isBraceUfo,
  type KumikoProjectUfoSource,
  listDesignspaceMasters,
  listProjectUfoSources,
  resolvePulledLayerId,
} from '@/lib/github/sync/ufoExportSources'
import { refreshCompositeMetrics } from '@/lib/github/sync/compositeMetrics'
import { buildMetadata } from '@/lib/github/sync/ufoExportManifest'
import {
  rebuildBracketLayers,
  ufoGlyphToGlyphData,
  withLayerComments,
} from '@/lib/github/sync/ufoGlyphRecords'

export interface ApplyRemoteResult {
  appliedCount: number
  remainingConflicts: number
}

const isOtherDraftActive = (
  project: KumikoProjectRecord,
  report: ProjectSyncReport
) => {
  const active = project.sourceData?.ufo?.lastSync
  return Boolean(
    active &&
    !sameGitTarget(active, report.target) &&
    changeDraftsForProject(project).some((draft) =>
      sameGitTarget(draft, active)
    )
  )
}

type Plist = Record<string, unknown>

// Each file only speaks for the fields it stores. Taking them all because one
// file moved would overwrite unsent local edits to the others.
const pickPulledFontFields = (input: {
  project: KumikoProjectRecord
  remote: ReturnType<typeof buildUfoFontLevelFontData>
  remoteLib: Record<string, unknown>
  takenFiles: ReadonlySet<string>
}): Partial<KumikoProjectRecord> => {
  const { project, remote, remoteLib, takenFiles } = input
  const tookInfo = takenFiles.has('fontinfo.plist')
  const tookLib = takenFiles.has('lib.plist')
  const infoSide = tookInfo ? remote.fontInfo : project.fontInfo
  const libSide = tookLib ? remote.fontInfo : project.fontInfo
  return {
    ...(tookInfo || tookLib
      ? {
          fontInfo: infoSide && {
            ...infoSide,
            openTypeNameRecords: libSide?.openTypeNameRecords,
            localizedNames: libSide?.localizedNames,
          },
        }
      : {}),
    ...(tookInfo
      ? {
          unitsPerEm: remote.unitsPerEm,
          lineMetricsHorizontalLayout: remote.lineMetricsHorizontalLayout,
        }
      : {}),
    ...(tookLib
      ? {
          // A designspace project keeps its axes in the designspace.
          ...(project.sourceData?.ufo?.designspacePath
            ? {}
            : { axes: remote.axes }),
          // Without saved settings the importer guesses them from outlines,
          // which a font-level pull does not load.
          ...(KUMIKO_SETTINGS_LIB_KEY in remoteLib
            ? { settings: remote.settings }
            : {}),
        }
      : {}),
    ...(takenFiles.has('features.fea')
      ? { openTypeFeatures: remote.openTypeFeatures }
      : {}),
  }
}

const takePulledGuidelines = (
  sources: NonNullable<KumikoProjectRecord['sources']>,
  getTakenFontInfo: (ufoId: string) => Record<string, unknown> | null
) => {
  const next = { ...sources }
  for (const source of listSourcesWithKerning(sources)) {
    const { openedUfoId } = source
    const isOpenedAlone =
      openedUfoId && findMasterOfUfo(sources, openedUfoId) === source
    const fontinfo = getTakenFontInfo(
      isOpenedAlone ? openedUfoId : getSourceUfoId(source)
    )
    if (!fontinfo) continue
    next[source.id] = {
      ...source,
      guidelines: undefined,
      ...readUfoFontGuidelines(fontinfo),
    }
  }
  return next
}

// Pairs name their groups by id here and by groups.plist key in a UFO. Taking
// only one of the two files has to keep the other side's references resolving.
const makeKerningLinker = (
  project: KumikoProjectRecord,
  keyById: Map<string, string>,
  tookGroups: boolean
) => {
  const idByKey = new Map([...keyById].map(([id, key]) => [key, id]))
  const { groupByReference } = buildKerningGroupMaps(project.kerningGroups)
  return {
    kept: (pairs: KerningPair[]) =>
      tookGroups
        ? relinkKerningPairs(pairs, (classId) => {
            const group = groupByReference.get(classId)
            return group && keyById.get(group.id)
          })
        : pairs,
    pulled: (pairs: KerningPair[]) =>
      tookGroups
        ? pairs
        : relinkKerningPairs(pairs, (classId) => idByKey.get(classId)),
  }
}

const fileNameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

const REMOVABLE_FONT_FILES = new Set([
  'features.fea',
  'groups.plist',
  'kerning.plist',
])

const loadGlyphsNamingAxes = async (
  projectId: string,
  renamedAxes: RenamedAxes
) => {
  if (Object.keys(renamedAxes).length === 0) return []
  const { specialLayers } = await listKumikoGlyphExportScanForProject(projectId)
  return loadKumikoGlyphRecords(
    [...new Set(specialLayers.map(({ glyphId }) => glyphId))].map((glyphId) =>
      makeKumikoGlyphKey(projectId, glyphId)
    )
  )
}

const pickPulledDesignspaceFields = (
  project: KumikoProjectRecord,
  text: string
) => {
  const path = project.sourceData?.ufo?.designspacePath ?? 'designspace'
  const next = parseDesignspace(text, path)
  const current = project.sourceData?.ufo?.designspace
  const identify = (sources: typeof next.sources) =>
    JSON.stringify(
      sources
        // Masters of the same name are told apart by their order.
        .map(({ filename, layer, name }, index) => [
          filename,
          layer ?? null,
          name,
          sources.slice(0, index).filter((item) => item.name === name).length,
        ])
        .sort()
    )
  // Glyph layers are keyed by master, so another set of masters needs the whole
  // font read again.
  if (current && identify(current.sources) !== identify(next.sources)) {
    throw new Error(
      `遠端的「${path}」增減或重新命名了母版，無法直接套用，請重新匯入這個專案。`
    )
  }
  const ufo = project.sourceData?.ufo
  const locationById = new Map(
    listDesignspaceMasters({
      ...project,
      axes: designspaceToFontAxes(next),
      sourceData: { ...project.sourceData, ufo: { ...ufo, designspace: next } },
    }).map(({ sourceId, location }) => [sourceId, location])
  )
  return {
    project: {
      axes: designspaceToFontAxes(next),
      exportInstances: designspaceToExportInstances(next),
      sources:
        project.sources &&
        Object.fromEntries(
          Object.entries(project.sources).map(([id, source]) => [
            id,
            {
              ...source,
              location: locationById.get(id) ?? source.location,
            },
          ])
        ),
    },
    ufo: { designspace: next },
  }
}

// Every path the project knows is inside these folders. Had they moved, each
// glyph would read as deleted.
const assertSameGlyphDirs = (
  project: KumikoProjectRecord,
  source: KumikoProjectUfoSource,
  parsedUfos: ParsedUfoFolder[]
) => {
  const ufo = parsedUfos.find(
    (item) => item.relativePath === source.relativePath
  )
  const { defaultLayer } = getUfoSource(project, source.ufoId, source)
  const remote = ufo
    ? parseUfoMetadataFiles({
        projectId: project.projectId,
        ufo,
        updatedAt: 0,
      })
    : null
  const isSame =
    remote?.defaultLayer.glyphDir === defaultLayer.glyphDir &&
    source.layers.every(
      (layer) =>
        !isUfoBackgroundLayer(layer, defaultLayer) ||
        remote.metadata.layers.every(
          (item) =>
            item.layerId !== layer.layerId || item.glyphDir === layer.glyphDir
        )
    )
  if (!isSame) {
    throw new Error(
      `遠端的「${source.relativePath}」搬動了字符資料夾，無法直接套用，請重新匯入這個專案。`
    )
  }
}

export const applyKumikoRemoteSnapshot = async (input: {
  projectId: string
  report: ProjectSyncReport
  resolutions?: Record<string, SyncConflictResolution>
  // Lets the git transport supply the remote tree from a fetched commit instead
  // of downloading an archive. Same shape either way, so everything downstream
  // of here is shared between the two transports.
  remoteUfos?: ParsedUfoFolder[]
  // Taking updates into a submitted draft leaves that draft the active one.
  keepActiveDraft?: boolean
  listedUntilHeadMoves?: ReadonlySet<string>
  // By path, for files whose comments both sides may have changed.
  mergedComments?: ReadonlyMap<string, unknown[] | undefined>
  // Not sent as they are, though no entry says so.
  unsentGlyphIds?: ReadonlySet<string>
  remoteDesignspace?: string | null
  // Fills in what the stored project lacks, on the copy that gets saved.
  completeProject?: (
    project: KumikoProjectRecord
  ) => Promise<KumikoProjectRecord>
  // Both sides before the pull. Left out where the remote replaces everything.
  formerUfos?: { base: ParsedUfoFolder[]; head: ParsedUfoFolder[] }
  // Runs once everything has parsed, right before canonical records change.
  beforeWrite?: () => Promise<unknown>
}): Promise<ApplyRemoteResult> => {
  const resolutions = input.resolutions ?? {}
  const storedProject = await loadKumikoProjectRecord(input.projectId)
  if (!storedProject) {
    throw new Error('找不到專案資料，無法套用遠端更新')
  }
  const project =
    (await input.completeProject?.(storedProject)) ?? storedProject
  const ufoSources = listProjectUfoSources(project)
  const primarySource = getDefaultUfoSource(project, ufoSources)
  if (!primarySource) {
    throw new Error('專案沒有可同步的 UFO 來源')
  }
  const timestamp = Date.now()
  const parsedUfos =
    input.remoteUfos ??
    buildWorkspaceFileMapFromEntries(
      (
        await fetchGitHubArchiveSnapshot({
          repo: `${input.report.target.owner}/${input.report.target.repo}`,
          ref: input.report.remoteHeadSha,
        })
      ).ufoEntries
    )
  for (const source of ufoSources) {
    assertSameGlyphDirs(project, source, parsedUfos)
  }
  const affectedGlyphIds = [
    ...new Set(
      input.report.entries
        .map((entry) => entry.glyphName)
        .filter((glyphName): glyphName is string => Boolean(glyphName))
    ),
  ]
  const existingGlyphs = await loadKumikoGlyphRecords(
    affectedGlyphIds.map((glyphId) =>
      makeKumikoGlyphKey(input.projectId, glyphId)
    )
  )
  const existingById = new Map(
    existingGlyphs.map((glyph) => [glyph.glyphId, glyph])
  )
  // Keyed so a glyph touched in several masters merges into one record rather
  // than the last master overwriting the others.
  const recordsToSave = new Map<string, KumikoGlyphRecord>()
  const deletedIds = new Set<string>()
  const arrivedIds = new Set<string>()
  const nextContentsByUfoId = new Map<string, Record<string, string>>(
    ufoSources.map((entry) => [entry.ufoId, { ...entry.contents }])
  )
  // Left out where nothing says how the backgrounds are filed.
  const nextBackgroundsByUfoId = new Map(
    ufoSources.map((source) => {
      const { defaultLayer } = getUfoSource(project, source.ufoId, source)
      const files = parsedUfos.find(
        (ufo) => ufo.relativePath === source.relativePath
      )?.files
      const byDir: Record<string, Record<string, string>> = {}
      for (const layer of source.layers) {
        const text = files?.[`${layer.glyphDir}/contents.plist`]
        const known =
          source.backgroundContents?.[layer.glyphDir] ??
          (text ? (parseXmlPlist(text) as Record<string, string>) : null)
        if (known && isUfoBackgroundLayer(layer, defaultLayer)) {
          byDir[layer.glyphDir] = { ...known }
        }
      }
      return [source.ufoId, byDir] as const
    })
  )
  const arrivedBackgrounds = new Set<string>()
  let nextGlyphOrder = [...project.glyphOrder]
  let appliedCount = 0
  let remainingConflicts = 0

  // A glyph spans one file per master and layer. Pulling one of them must not
  // mark the local edits in the others as sent.
  const glyphsWithLocalEdits = new Set(
    input.report.entries
      .filter(
        (entry) =>
          entry.status === 'localModified' ||
          entry.status === 'localDeleted' ||
          entry.keptDrawing !== undefined ||
          (entry.status === 'conflict' &&
            (resolutions[entry.path] !== 'takeRemote' ||
              input.mergedComments?.has(entry.path)))
      )
      .map((entry) => entry.glyphName)
  )
  input.unsentGlyphIds?.forEach((id) => glyphsWithLocalEdits.add(id))

  const libByUfoId = new Map<string, Record<string, unknown>>()
  const productionNamesByUfoId = new Map(
    ufoSources.map((source) => {
      const libText = parsedUfos.find(
        (ufo) => ufo.relativePath === source.relativePath
      )?.files['lib.plist']
      if (!libText) {
        return [source.ufoId, undefined] as const
      }
      const lib = parseXmlPlist(libText)
      if (!Array.isArray(lib)) libByUfoId.set(source.ufoId, lib)
      const names = !Array.isArray(lib) ? lib['public.postscriptNames'] : null
      return [
        source.ufoId,
        names && typeof names === 'object'
          ? (names as Record<string, string>)
          : {},
      ] as const
    })
  )

  const isBackgroundPath = (source: KumikoProjectUfoSource, path: string) => {
    const { defaultLayer } = getUfoSource(project, source.ufoId, source)
    return source.layers.some(
      (layer) =>
        isUfoBackgroundLayer(layer, defaultLayer) &&
        path.startsWith(`${source.relativePath}/${layer.glyphDir}/`)
    )
  }

  const projectGlyphIds = await listKumikoGlyphIds(input.projectId)
  const substitutes = findProjectSubstitutes(
    project,
    projectGlyphIds,
    input.remoteDesignspace ?? null
  )

  // Null clears the background: deleting that file does not delete the glyph.
  const setBackground = (
    source: KumikoProjectUfoSource,
    glyphName: string,
    background: GlyphLayerData['background']
  ) => {
    const existing = recordsToSave.get(glyphName) ?? existingById.get(glyphName)
    const glyph = existing ? kumikoGlyphRecordToGlyphData(existing) : null
    const layerId = resolvePulledLayerId(project, source, glyph?.layers)
    const layer = glyph?.layers?.[layerId]
    if (!existing || !glyph || !layer) {
      return false
    }
    const record = glyphDataToKumikoGlyphRecord({
      projectId: input.projectId,
      glyph: {
        ...glyph,
        layers: {
          ...glyph.layers,
          [layerId]: { ...layer, background },
        },
      },
      updatedAt: timestamp,
      exportDirty: existing.exportDirty === 1,
      syncDirty: glyphsWithLocalEdits.has(glyphName),
      projectOutlineType: project.settings?.outlineType,
    })
    recordsToSave.set(glyphName, {
      ...record,
      exportedDigest: existing.exportedDigest,
      syncedDigest: existing.syncedDigest,
      sourceData: existing.sourceData,
    })
    return true
  }

  const takeRemoteBackground = (
    source: KumikoProjectUfoSource,
    path: string
  ) => {
    const innerPath = path.slice(source.relativePath.length + 1)
    const text = parsedUfos.find(
      (ufo) => ufo.relativePath === source.relativePath
    )?.files[innerPath]
    if (!text) {
      return false
    }
    const parsedGlyph = parseGlifText(
      text,
      innerPath.slice(innerPath.lastIndexOf('/') + 1)
    )
    const separator = innerPath.lastIndexOf('/')
    const listing = nextBackgroundsByUfoId.get(source.ufoId)?.[
      innerPath.slice(0, separator)
    ]
    if (listing) {
      listing[parsedGlyph.glyphName] = innerPath.slice(separator + 1)
    }
    arrivedBackgrounds.add(
      `${path.slice(0, path.lastIndexOf('/') + 1)}${parsedGlyph.glyphName}`
    )
    const record = {
      ...parsedGlyph,
      projectId: input.projectId,
      ufoId: source.ufoId,
      layerId: 'background',
      dirty: false,
      dirtyIndex: 0 as const,
      updatedAt: timestamp,
    }
    return setBackground(
      source,
      parsedGlyph.glyphName,
      glyphRecordToLayerContent(record, buildBoundsResolver([record]))
    )
  }

  // A glyph is only gone once every master that had it dropped it.
  const droppedBy = new Map<string, Set<string>>()
  const isUpstream = (source: KumikoProjectUfoSource) =>
    parsedUfos.some(
      ({ relativePath, files }) =>
        relativePath === source.relativePath && Object.keys(files).length > 0
    )
  const isDrawnIn = (glyphName: string, source: KumikoProjectUfoSource) => {
    const { layers } =
      recordsToSave.get(glyphName) ?? existingById.get(glyphName) ?? {}
    return (
      !layers ||
      Boolean(
        findLayerOfUfo(layers, {
          canonicalLayerId: getCanonicalLayerIdForUfo(project, source),
          ufoId: source.ufoId,
        })
      )
    )
  }
  const hasDropped = (glyphName: string, source: KumikoProjectUfoSource) =>
    droppedBy.get(glyphName)?.has(source.ufoId) ||
    (!(glyphName in source.contents) && !isDrawnIn(glyphName, source)) ||
    // Upstream may not have an added master yet, nor all glyphs in it.
    ((source.isAddedMaster || isBraceUfo(source)) &&
      (!(glyphName in source.contents) || !isUpstream(source)))
  const countRemoteDeleted = (
    glyphName: string,
    source: KumikoProjectUfoSource
  ) => {
    const dropped = droppedBy.get(glyphName) ?? new Set()
    droppedBy.set(glyphName, dropped.add(source.ufoId))
    delete nextContentsByUfoId.get(source.ufoId)?.[glyphName]
    return ufoSources.every((item) => hasDropped(glyphName, item))
  }

  // Only a whole-tree source carries these; a git pull filters leftovers itself.
  const listedFilesByUfoId = new Map(
    ufoSources.flatMap((source) => {
      const { glyphDir } = getUfoSource(
        project,
        source.ufoId,
        source
      ).defaultLayer
      const text = parsedUfos.find(
        (ufo) => ufo.relativePath === source.relativePath
      )?.files[`${glyphDir}/contents.plist`]
      return text
        ? [[source.ufoId, new Set(Object.values(parseXmlPlist(text)))] as const]
        : []
    })
  )
  const namesByUfoId = new Map(
    ufoSources.map((source) => {
      const names = new Map<string, string[]>()
      for (const [name, fileName] of Object.entries(source.contents)) {
        names.set(fileName, [...(names.get(fileName) ?? []), name])
      }
      return [source.ufoId, names] as const
    })
  )

  const pulledSubstitutes = new Map<
    string,
    { record: UfoGlyphRecord; text: string } | null
  >()

  const takeRemoteEntry = async (
    source: KumikoProjectUfoSource,
    {
      fileName,
      glyphName,
      renamedFrom,
      status,
    }: ProjectSyncReport['entries'][number]
  ) => {
    const { defaultLayer } = getUfoSource(project, source.ufoId, source)
    const remoteUfo =
      parsedUfos.find((ufo) => ufo.relativePath === source.relativePath) ?? null
    const text = remoteUfo?.files[`${defaultLayer.glyphDir}/${fileName}`]
    const listed = listedFilesByUfoId.get(source.ufoId)
    if (!text || (listed && !listed.has(fileName))) {
      return false
    }
    const parsedGlyph = parseGlifText(text, fileName)
    // The file now holds another glyph, so the one it held lost it.
    const contents = nextContentsByUfoId.get(source.ufoId)
    const formerNames = new Set(
      namesByUfoId.get(source.ufoId)?.get(fileName) ?? []
    )
    // The listing does not know a name given here since the last send.
    if (status === 'conflict' && glyphName && !contents?.[glyphName]) {
      formerNames.add(glyphName)
    }
    for (const name of formerNames) {
      if (
        name === parsedGlyph.glyphName ||
        (contents?.[name] ?? fileName) !== fileName
      ) {
        continue
      }
      // Upstream never had a glyph that got its name here, so it only moves.
      if (renamedFrom && name === glyphName) {
        delete contents?.[name]
      } else if (countRemoteDeleted(name, source)) {
        deletedIds.add(name)
      }
    }
    if (substitutes.isSubstitute(parsedGlyph.glyphName)) {
      const record = {
        ...parsedGlyph,
        projectId: input.projectId,
        ufoId: source.ufoId,
        layerId: defaultLayer.layerId,
        dirty: false,
        dirtyIndex: 0 as const,
        updatedAt: timestamp,
      }
      pulledSubstitutes.set(`${source.ufoId}/${parsedGlyph.glyphName}`, {
        record,
        text,
      })
      nextContentsByUfoId.get(source.ufoId)![parsedGlyph.glyphName] = fileName
      return true
    }
    const sourceHash = hashString(text)
    const remoteBlobSha = await gitBlobShaFromText(text)
    const existing =
      recordsToSave.get(parsedGlyph.glyphName) ??
      existingById.get(parsedGlyph.glyphName)
    const names = productionNamesByUfoId.get(source.ufoId)
    const glyphData = ufoGlyphToGlyphData({
      project: pulledProject,
      activeUfoId: source.ufoId,
      record: {
        ...parsedGlyph,
        projectId: input.projectId,
        ufoId: source.ufoId,
        layerId: defaultLayer.layerId,
        remoteBlobSha,
        dirty: false,
        dirtyIndex: 0,
        updatedAt: timestamp,
      },
      text,
      existing,
      remoteBlobSha,
      production: names && (names[parsedGlyph.glyphName] ?? null),
    })
    const hasLocalEdits = glyphsWithLocalEdits.has(parsedGlyph.glyphName)
    const record = glyphDataToKumikoGlyphRecord({
      projectId: input.projectId,
      glyph: glyphData,
      updatedAt: timestamp,
      exportDirty: hasLocalEdits,
      syncDirty: hasLocalEdits,
      projectOutlineType: project.settings?.outlineType,
    })
    recordsToSave.set(parsedGlyph.glyphName, {
      ...record,
      exportedDigest: sourceHash,
      syncedDigest: sourceHash,
      sourceData: {
        ...record.sourceData,
        ufo: {
          ...record.sourceData?.ufo,
          remoteBlobSha: null,
          remoteBlobShaByUfoId: {
            ...existing?.sourceData?.ufo?.remoteBlobShaByUfoId,
            [source.ufoId]: remoteBlobSha,
          },
        },
      },
    })
    arrivedIds.add(parsedGlyph.glyphName)
    if (contents) {
      contents[parsedGlyph.glyphName] = fileName
    }
    if (!nextGlyphOrder.includes(parsedGlyph.glyphName)) {
      nextGlyphOrder.push(parsedGlyph.glyphName)
    }
    return true
  }

  // Maps a report entry back to the UFO that owns its path.
  const sourceForPath = (path: string) =>
    ufoSources.find((entry) => path.startsWith(`${entry.relativePath}/`)) ??
    primarySource

  const tookFile = (ufoId: string, fileName: string) => {
    const source = ufoSources.find((entry) => entry.ufoId === ufoId)
    return Boolean(
      source && takenFontPaths.has(`${source.relativePath}/${fileName}`)
    )
  }
  const takenFontPaths = new Set<string>()
  const keptFontPaths = new Set<string>()

  const fontLevelEntries = input.report.entries.filter(
    (entry) => entry.kind === 'font'
  )
  const appliedFontLevelShas: Record<string, string> = {}
  let applyFontLevel = false
  const takenFontFiles = new Set<string>()
  const removedLibPaths = new Set<string>()
  for (const entry of fontLevelEntries) {
    const takeRemote =
      entry.status === 'remoteModified' ||
      entry.status === 'remoteAdded' ||
      entry.status === 'remoteDeleted' ||
      (entry.status === 'conflict' &&
        (resolutions[entry.path] === 'takeRemote' ||
          // This one arrives merged, with the local side of the conflict in it.
          (resolutions[entry.path] === 'keepLocal' &&
            entry.fileName === 'lib.plist')))
    if (entry.status === 'conflict' && resolutions[entry.path] === undefined) {
      keptFontPaths.add(entry.path)
      remainingConflicts += 1
      continue
    }
    if (
      !takeRemote &&
      entry.status === 'conflict' &&
      resolutions[entry.path] === 'keepLocal'
    ) {
      // Re-baseline so the next report compares against what the remote holds.
      keptFontPaths.add(entry.path)
      if (entry.remoteSha) {
        appliedFontLevelShas[entry.path] = entry.remoteSha
      }
      appliedCount += 1
      continue
    }
    if (takeRemote && !entry.remoteSha && entry.fileName === 'lib.plist') {
      removedLibPaths.add(entry.path)
      appliedCount += 1
      continue
    }
    // Listings follow their glyphs, and a font without its lib or fontinfo says
    // nothing about the settings stored there.
    if (
      !takeRemote ||
      (!entry.remoteSha && !REMOVABLE_FONT_FILES.has(entry.fileName))
    ) {
      continue
    }
    applyFontLevel = true
    takenFontPaths.add(entry.path)
    if (sourceForPath(entry.path) === primarySource) {
      takenFontFiles.add(entry.fileName)
    }
    if (entry.remoteSha) {
      appliedFontLevelShas[entry.path] = entry.remoteSha
    }
    appliedCount += 1
  }
  const designspaceFields =
    input.remoteDesignspace &&
    takenFontPaths.has(project.sourceData?.ufo?.designspacePath ?? '')
      ? pickPulledDesignspaceFields(project, input.remoteDesignspace)
      : null
  const pulledProject: KumikoProjectRecord = designspaceFields
    ? {
        ...project,
        ...designspaceFields.project,
        sourceData: {
          ...project.sourceData,
          ufo: { ...project.sourceData?.ufo, ...designspaceFields.ufo },
        },
      }
    : project
  const renamedAxes = findRenamedAxes(
    describeAxes(project.axes),
    describeAxes(pulledProject.axes)
  )
  const formerRules =
    withAxisNames(
      readProjectDesignspace(project) ?? { axes: [], sources: [] },
      describeAxes(pulledProject.axes)
    ).rules ?? []
  for (const record of await loadGlyphsNamingAxes(
    input.projectId,
    renamedAxes
  )) {
    const renamed = {
      ...record,
      layers: renameLayerAxes(record.layers, renamedAxes),
      updatedAt: timestamp,
    }
    recordsToSave.set(record.glyphId, renamed)
  }

  // Backgrounds attach to their glyph, so the glyph itself has to land first.
  const glyphEntries = input.report.entries
    .filter((entry) => entry.kind !== 'font')
    .map((entry) => {
      const source = sourceForPath(entry.path)
      return {
        entry,
        source,
        isBackground: isBackgroundPath(source, entry.path),
      }
    })
    // Removals go first: a moved file is one removal and one arrival.
    .sort(
      (left, right) =>
        Number(left.isBackground) - Number(right.isBackground) ||
        Number(left.entry.remoteSha !== null) -
          Number(right.entry.remoteSha !== null)
    )
  const takenBackgrounds: Array<
    Pick<(typeof glyphEntries)[number], 'entry' | 'source'>
  > = []
  const removeSubstitute = (
    source: KumikoProjectUfoSource,
    fileName: string
  ) => {
    for (const name of namesByUfoId.get(source.ufoId)?.get(fileName) ?? []) {
      const contents = nextContentsByUfoId.get(source.ufoId)
      // It may already have arrived in another file.
      if (substitutes.isSubstitute(name) && contents?.[name] === fileName) {
        pulledSubstitutes.set(`${source.ufoId}/${name}`, null)
        delete contents[name]
      }
    }
  }
  const keepDrawing = (
    { glyphName, remoteSha }: ProjectSyncReport['entries'][number],
    source: KumikoProjectUfoSource
  ) => {
    const existing =
      recordsToSave.get(glyphName ?? '') ?? existingById.get(glyphName ?? '')
    if (!glyphName || !existing || !remoteSha) return
    // Re-baseline this master so the next report sees it as settled.
    recordsToSave.set(glyphName, {
      ...existing,
      sourceData: {
        ...existing.sourceData,
        ufo: {
          ...existing.sourceData?.ufo,
          remoteBlobShaByUfoId: {
            ...existing.sourceData?.ufo?.remoteBlobShaByUfoId,
            [source.ufoId]: remoteSha,
          },
        },
      },
      updatedAt: timestamp,
    })
  }
  for (const { entry, source, isBackground } of glyphEntries) {
    if (
      entry.substitute &&
      entry.remoteSha === null &&
      (entry.status === 'remoteDeleted' ||
        (entry.status === 'conflict' &&
          resolutions[entry.path] === 'takeRemote'))
    ) {
      removeSubstitute(source, entry.fileName)
      appliedCount += 1
      continue
    }
    if (isBackground) {
      const isConflict = entry.status === 'conflict'
      const resolution = resolutions[entry.path]
      if (isConflict && resolution === undefined) {
        remainingConflicts += 1
      } else if (isConflict && resolution === 'keepLocal') {
        appliedCount += 1
        if (entry.movedTo && entry.glyphName) {
          takeRemoteBackground(source, entry.path)
          const dir = entry.path.slice(
            source.relativePath.length + 1,
            entry.path.lastIndexOf('/')
          )
          const listing = nextBackgroundsByUfoId.get(source.ufoId)?.[dir]
          if (listing) listing[entry.glyphName] = fileNameOf(entry.movedTo)
        }
      } else if (isConflict || entry.status.startsWith('remote')) {
        takenBackgrounds.push({ entry, source })
        const applied = entry.remoteSha
          ? takeRemoteBackground(source, entry.path)
          : entry.glyphName !== null
        appliedCount += applied ? 1 : 0
      }
      continue
    }
    switch (entry.status) {
      case 'remoteModified':
      case 'remoteAdded': {
        if (entry.keptDrawing === 'ours') {
          keepDrawing(entry, source)
          appliedCount += 1
          break
        }
        if (await takeRemoteEntry(source, entry)) {
          appliedCount += 1
        }
        break
      }
      case 'remoteDeleted': {
        if (entry.glyphName && countRemoteDeleted(entry.glyphName, source)) {
          deletedIds.add(entry.glyphName)
          appliedCount += 1
        }
        break
      }
      case 'conflict': {
        const resolution = resolutions[entry.path]
        if (resolution === 'takeRemote') {
          if (entry.remoteSha === null && entry.glyphName) {
            if (countRemoteDeleted(entry.glyphName, source)) {
              deletedIds.add(entry.glyphName)
            }
            appliedCount += 1
          } else if (await takeRemoteEntry(source, entry)) {
            appliedCount += 1
          }
        } else if (resolution === 'keepLocal' && entry.glyphName) {
          appliedCount += 1
          keepDrawing(entry, source)
          const contents = nextContentsByUfoId.get(source.ufoId)
          if (entry.movedTo && contents) {
            contents[entry.glyphName] = fileNameOf(entry.movedTo)
            await takeRemoteEntry(source, { ...entry, status: 'remoteAdded' })
          }
        } else {
          remainingConflicts += 1
        }
        break
      }
      default:
        break
    }
  }

  for (const { entry, source } of glyphEntries) {
    const { glyphName, path } = entry
    const record = glyphName ? recordsToSave.get(glyphName) : undefined
    if (glyphName && record && input.mergedComments?.has(path)) {
      recordsToSave.set(
        glyphName,
        withLayerComments(
          pulledProject,
          source,
          record,
          input.mergedComments.get(path)
        )
      )
    }
  }

  // The file went or holds another glyph's background now, and no other file
  // brought this one back.
  for (const { entry, source } of takenBackgrounds) {
    const dirEnd = entry.path.lastIndexOf('/')
    const name = entry.glyphName
    if (
      name === null ||
      arrivedBackgrounds.has(`${entry.path.slice(0, dirEnd + 1)}${name}`)
    ) {
      continue
    }
    if (!entry.renamedFrom) setBackground(source, name, null)
    const listing = nextBackgroundsByUfoId.get(source.ufoId)?.[
      entry.path.slice(source.relativePath.length + 1, dirEnd)
    ]
    if (listing?.[name] === entry.fileName) {
      delete listing[name]
    }
  }

  // Every old path went, but another one brought the glyph back.
  for (const glyphId of arrivedIds) {
    deletedIds.delete(glyphId)
  }
  // Rules and substitutes only show in the bracket layers of their glyph.
  const nextDesignspace = designspaceFields?.ufo.designspace
  const nextRules = nextDesignspace
    ? (nextDesignspace.rules ?? [])
    : formerRules
  const axes = (designspaceFields?.project.axes ?? project.axes)?.axes ?? []
  const describeOwnRules = (rules: typeof nextRules, glyphId: string) =>
    describeSubstitutions(
      rules.map((rule) => ({
        ...rule,
        substitutions: rule.substitutions.filter(
          ({ name }) => name === glyphId
        ),
      })),
      axes
    )
  const rebuiltIds = [
    ...new Set(
      substitutes.names.flatMap((name) => {
        const isPulled = ufoSources.some(({ ufoId }) =>
          pulledSubstitutes.has(`${ufoId}/${name}`)
        )
        return substitutes
          .ownersOf(name)
          .filter(
            (glyphId) =>
              (projectGlyphIds.has(glyphId) || arrivedIds.has(glyphId)) &&
              !deletedIds.has(glyphId) &&
              (isPulled ||
                describeOwnRules(formerRules, glyphId) !==
                  describeOwnRules(nextRules, glyphId))
          )
      })
    ),
  ]
  const storedOwners = await loadKumikoGlyphRecords(
    rebuiltIds.map((glyphId) => makeKumikoGlyphKey(input.projectId, glyphId))
  )
  const storedOwnerById = new Map(
    storedOwners.map((record) => [record.glyphId, record])
  )
  for (const glyphId of rebuiltIds) {
    const existing = recordsToSave.get(glyphId) ?? storedOwnerById.get(glyphId)
    if (!existing) continue
    const isEdited =
      existing.syncDirty === 1 || glyphsWithLocalEdits.has(glyphId)
    const record = glyphDataToKumikoGlyphRecord({
      projectId: input.projectId,
      glyph: rebuildBracketLayers({
        project,
        glyph: kumikoGlyphRecordToGlyphData(existing),
        isEdited,
        formerRules,
        rules: nextRules,
        axes,
        pulled: pulledSubstitutes,
      }),
      updatedAt: timestamp,
      exportDirty: existing.exportDirty === 1,
      syncDirty: isEdited,
      projectOutlineType: project.settings?.outlineType,
    })
    recordsToSave.set(glyphId, {
      ...record,
      exportedDigest: existing.exportedDigest,
      syncedDigest: existing.syncedDigest,
      sourceData: existing.sourceData,
    })
  }
  // A glyph that no rule substitutes in any more is not one of ours to remove.
  if (nextDesignspace) {
    const kept = findSubstitutes(nextRules, (name) => projectGlyphIds.has(name))
    for (const name of substitutes.names) {
      if (kept.isSubstitute(name)) continue
      for (const contents of nextContentsByUfoId.values()) {
        delete contents[name]
      }
    }
  }

  // An added master that upstream does not have still has to drop its file.
  const ownUfoIds = new Set(
    ufoSources.flatMap((source) =>
      source.isAddedMaster && !isUpstream(source) ? [source.ufoId] : []
    )
  )
  for (const contents of [
    ...[...nextContentsByUfoId].flatMap(([ufoId, item]) =>
      ownUfoIds.has(ufoId) ? [] : [item]
    ),
    ...[...nextBackgroundsByUfoId.values()].flatMap((byDir) =>
      Object.values(byDir)
    ),
  ]) {
    for (const glyphId of deletedIds) {
      delete contents[glyphId]
    }
  }
  // Until HEAD has moved on, only the listing tells that these are gone.
  const listedIds = [...deletedIds].filter(
    (id) => remainingConflicts > 0 || input.listedUntilHeadMoves?.has(id)
  )
  if (listedIds.length > 0) {
    for (const { ufoId, contents: former } of ufoSources) {
      const contents = nextContentsByUfoId.get(ufoId)
      if (!contents) continue
      const usedFiles = new Set(Object.values(contents))
      for (const glyphId of listedIds) {
        const fileName = former[glyphId]
        if (fileName && !usedFiles.has(fileName)) contents[glyphId] = fileName
      }
    }
  }
  nextGlyphOrder = nextGlyphOrder.filter((glyphId) => !deletedIds.has(glyphId))

  // Production names live in lib.plist, so one can change without its glyph.
  if (takenFontFiles.has('lib.plist')) {
    const names = productionNamesByUfoId.get(primarySource.ufoId) ?? {}
    const scan = await listKumikoGlyphExportScanForProject(input.projectId)
    const staleIds = scan.metadata
      .filter(
        (glyph) =>
          // An archive's lib does not carry unsent names the way a merged one does.
          (input.remoteUfos || !glyphsWithLocalEdits.has(glyph.glyphId)) &&
          (glyph.production ?? glyph.glyphId) !==
            (names[glyph.glyphId] ?? glyph.glyphId)
      )
      .map((glyph) => makeKumikoGlyphKey(input.projectId, glyph.glyphId))
    for (const stored of await loadKumikoGlyphRecords(staleIds)) {
      const glyph = recordsToSave.get(stored.glyphId) ?? stored
      recordsToSave.set(glyph.glyphId, {
        ...glyph,
        production: names[glyph.glyphId] ?? null,
        updatedAt: timestamp,
      })
    }
  }

  const ufoBefore = project.sourceData?.ufo
  // Not known by which list the glyphs were hidden: every listed one is set.
  const isReadAnew = !ufoBefore?.areSkippedGlyphsRead
  const skippedBefore = new Set(
    ufoBefore && isReadAnew
      ? listSkippedInUfos(ufoBefore).flat()
      : readSkippedGlyphs(ufoBefore)
  )
  const skippedNow = new Set(
    readSkippedGlyphs({
      ...pulledProject.sourceData?.ufo,
      ufos: project.sourceData?.ufo?.ufos?.map((ufo) =>
        tookFile(ufo.ufoId, 'lib.plist') && libByUfoId.get(ufo.ufoId)
          ? { ...ufo, libExtra: libByUfoId.get(ufo.ufoId) }
          : ufo
      ),
    })
  )
  const flippedIds = new Set(
    [...skippedBefore, ...skippedNow].filter(
      (name) => isReadAnew || skippedBefore.has(name) !== skippedNow.has(name)
    )
  )
  for (const glyph of await loadKumikoGlyphRecords(
    [...flippedIds]
      .filter((name) => !recordsToSave.has(name))
      .map((name) => makeKumikoGlyphKey(input.projectId, name))
  )) {
    recordsToSave.set(glyph.glyphId, { ...glyph, updatedAt: timestamp })
  }
  for (const [name, glyph] of recordsToSave) {
    const isNew = arrivedIds.has(name) && !existingById.has(name)
    if (isNew || flippedIds.has(name)) {
      recordsToSave.set(name, { ...glyph, export: !skippedNow.has(name) })
    }
  }

  // Re-read each remote UFO through the import parser so pulled font-level
  // state lands in canonical fields exactly the way an import would put it.
  const remoteFontLevelByUfoId = new Map(
    applyFontLevel
      ? ufoSources.flatMap((entry) => {
          const remoteUfo = parsedUfos.find(
            (ufo) => ufo.relativePath === entry.relativePath
          )
          // Only this project has an added master until it is merged.
          if (!remoteUfo || Object.keys(remoteUfo.files).length === 0) {
            return []
          }
          return [
            [
              entry.ufoId,
              parseUfoMetadataFiles({
                projectId: input.projectId,
                ufo: remoteUfo,
                updatedAt: timestamp,
              }).metadata,
            ] as const,
          ]
        })
      : []
  )
  for (const glyphId of deletedIds) {
    recordsToSave.delete(glyphId)
  }
  await refreshCompositeMetrics({
    project,
    ufoSources,
    records: recordsToSave,
    deletedIds,
    updatedAt: timestamp,
  })
  await input.beforeWrite?.()
  if (recordsToSave.size > 0) {
    await saveKumikoGlyphRecordBatch([...recordsToSave.values()])
  }
  if (deletedIds.size > 0) {
    await deleteKumikoGlyphRecordBatch(
      [...deletedIds].map((glyphId) =>
        makeKumikoGlyphKey(input.projectId, glyphId)
      )
    )
  }

  // Project-level fields come from the primary master; the others contribute
  // their own round-trip stores below.
  const remoteFontLevel =
    remoteFontLevelByUfoId.get(primarySource.ufoId) ?? null
  const remoteFontData = remoteFontLevel
    ? buildUfoFontLevelFontData(remoteFontLevel)
    : null

  if (takenFontFiles.has('lib.plist') && remoteFontLevel?.glyphOrder?.length) {
    const listed = new Set(remoteFontLevel.glyphOrder)
    nextGlyphOrder = [
      ...remoteFontLevel.glyphOrder,
      ...nextGlyphOrder.filter((glyphId) => !listed.has(glyphId)),
    ].filter((glyphId) => !deletedIds.has(glyphId))
  }

  // Remote kerning.plist changes on non-default UFOs land in the per-master
  // pair sets, so the next push round-trips them instead of clobbering.
  const masters = [
    primarySource,
    ...ufoSources.filter((source) => source !== primarySource),
  ]
  const tookAny = (fileName: string) =>
    ufoSources.some(({ ufoId }) => tookFile(ufoId, fileName))
  const describePulledFile = (
    { ufoId, relativePath }: KumikoProjectUfoSource,
    fileName: 'fontinfo.plist' | 'groups.plist'
  ): PulledFile => {
    const textIn = (ufos: ParsedUfoFolder[]) =>
      ufos.find((ufo) => ufo.relativePath === relativePath)?.files[fileName]
    const parse = (text: string | undefined) =>
      text ? (parseXmlPlist(text) as Plist) : {}
    const isTaken = tookFile(ufoId, fileName)
    const remote = textIn(parsedUfos)
    if (!input.formerUfos) {
      return { isTaken, base: null, head: {}, next: parse(remote) }
    }
    const base = textIn(input.formerUfos.base)
    const head = textIn(input.formerUfos.head)
    // What was sent from here and is not merged yet stays in the file.
    const isOurs =
      !isTaken &&
      (remote === base || keptFontPaths.has(`${relativePath}/${fileName}`))
    return {
      isTaken,
      base: parse(base),
      head: parse(head),
      next: parse(isOurs ? head : remote),
    }
  }
  const tookGroups = tookAny('groups.plist')
  const keyById = ufoKerningGroupKeys(
    project.kerningGroups,
    primarySource.groupsExtra
  )
  const links = makeKerningLinker(project, keyById, tookGroups)
  const nextFontInfos = tookAny('fontinfo.plist')
    ? pullFontInfos(
        masters.map((source) => ({
          ...describePulledFile(source, 'fontinfo.plist'),
          ufoId: source.ufoId,
          former: source.fontinfoExtra ?? {},
          isAddedMaster: source.isAddedMaster,
        })),
        buildMergedUfoFontInfo(
          project,
          primarySource,
          project.title || project.projectId
        )
      )
    : null
  const keptByMaster = (
    pairsByMaster: Record<string, KerningPair[]> | null | undefined
  ) =>
    Object.fromEntries(
      Object.entries(pairsByMaster ?? {}).map(([id, pairs]) => [
        id,
        links.kept(pairs),
      ])
    )
  const nextKerningPairsByMaster = keptByMaster(project.kerningPairsByMaster)
  const nextVerticalKerningPairsByMaster = keptByMaster(
    project.verticalKerningPairsByMaster
  )
  let kerningByMasterChanged =
    tookGroups && Boolean(project.kerningPairsByMaster)
  let verticalKerningByMasterChanged =
    tookGroups && Boolean(project.verticalKerningPairsByMaster)
  for (const [ufoId, remoteMetadata] of remoteFontLevelByUfoId) {
    for (const fontSource of Object.values(project.sources ?? {})) {
      if (getSourceUfoId(fontSource) !== ufoId) {
        continue
      }
      if (
        tookFile(ufoId, 'kerning.plist') &&
        project.kerningPairsByMaster?.[fontSource.id]
      ) {
        nextKerningPairsByMaster[fontSource.id] = links.pulled(
          parseUfoKerning(remoteMetadata?.groups, remoteMetadata?.kerning)
            .kerningPairs
        )
        kerningByMasterChanged = true
      }
      // Only a remote lib that carries the key speaks about vertical kerning:
      // a UFO whose lib another tool rewrote must not wipe the local set.
      if (
        tookFile(ufoId, 'lib.plist') &&
        remoteMetadata?.lib &&
        KUMIKO_VERTICAL_KERNING_LIB_KEY in remoteMetadata.lib &&
        project.verticalKerningPairsByMaster?.[fontSource.id]
      ) {
        nextVerticalKerningPairsByMaster[fontSource.id] = links.pulled(
          parseVerticalKerningLib(
            remoteMetadata.lib[KUMIKO_VERTICAL_KERNING_LIB_KEY]
          )
        )
        verticalKerningByMasterChanged = true
      }
    }
  }

  await saveKumikoProjectRecord({
    ...project,
    ...(remoteFontData
      ? pickPulledFontFields({
          project,
          remote: remoteFontData,
          remoteLib: remoteFontLevel?.lib ?? {},
          takenFiles: takenFontFiles,
        })
      : {}),
    ...(tookGroups
      ? {
          kerningGroups: pullKerningGroups(
            masters.map((source) => describePulledFile(source, 'groups.plist')),
            (project.kerningGroups ?? []).map((group) => ({
              ...group,
              id: keyById.get(group.id)!,
            }))
          ),
        }
      : {}),
    kerningPairs:
      remoteFontData && takenFontFiles.has('kerning.plist')
        ? links.pulled(remoteFontData.kerningPairs ?? [])
        : project.kerningPairs && links.kept(project.kerningPairs),
    verticalKerningPairs:
      remoteFontData && takenFontFiles.has('lib.plist')
        ? remoteFontData.verticalKerningPairs &&
          links.pulled(remoteFontData.verticalKerningPairs)
        : project.verticalKerningPairs &&
          links.kept(project.verticalKerningPairs),
    ...(kerningByMasterChanged
      ? { kerningPairsByMaster: nextKerningPairsByMaster }
      : {}),
    ...(verticalKerningByMasterChanged
      ? { verticalKerningPairsByMaster: nextVerticalKerningPairsByMaster }
      : {}),
    ...designspaceFields?.project,
    ...(tookAny('fontinfo.plist') && project.sources
      ? {
          sources: takePulledGuidelines(
            designspaceFields?.project.sources ?? project.sources,
            (ufoId) =>
              tookFile(ufoId, 'fontinfo.plist')
                ? (remoteFontLevelByUfoId.get(ufoId)?.fontinfo ?? {})
                : null
          ),
        }
      : {}),
    glyphOrder: nextGlyphOrder,
    sourceData: {
      ...project.sourceData,
      ufo: project.sourceData?.ufo
        ? {
            ...project.sourceData.ufo,
            ...designspaceFields?.ufo,
            areSkippedGlyphsRead: true,
            ufos: project.sourceData.ufo.ufos?.map((ufo) => {
              const remoteMetadata = remoteFontLevelByUfoId.get(ufo.ufoId)
              return {
                ...ufo,
                contents: nextContentsByUfoId.get(ufo.ufoId) ?? ufo.contents,
                // Saving an empty one would pass for knowing there are none.
                backgroundContents:
                  ufo.backgroundContents ||
                  Object.keys(nextBackgroundsByUfoId.get(ufo.ufoId) ?? {})
                    .length > 0
                    ? nextBackgroundsByUfoId.get(ufo.ufoId)
                    : undefined,
                glyphOrder: nextGlyphOrder,
                ...(nextFontInfos && {
                  fontinfoExtra: nextFontInfos.get(ufo.ufoId),
                }),
                ...(remoteMetadata
                  ? {
                      ...(tookFile(ufo.ufoId, 'metainfo.plist')
                        ? { metainfo: remoteMetadata.metainfo }
                        : {}),
                      ...(tookFile(ufo.ufoId, 'lib.plist')
                        ? { libExtra: remoteMetadata.lib }
                        : {}),
                      ...(tookFile(ufo.ufoId, 'groups.plist')
                        ? { groupsExtra: remoteMetadata.groups }
                        : {}),
                      ...(tookFile(ufo.ufoId, 'kerning.plist')
                        ? { kerningExtra: remoteMetadata.kerning }
                        : {}),
                    }
                  : {}),
                // What the settings were when the file went away, so a later
                // send can tell whether the user changed them.
                ...(removedLibPaths.has(`${ufo.relativePath}/lib.plist`)
                  ? {
                      libExtra: buildMetadata(project, ufo.ufoId, {}, [], ufo)
                        .lib,
                    }
                  : {}),
                remoteBlobShaByPath: {
                  ...ufo.remoteBlobShaByPath,
                  ...appliedFontLevelShas,
                },
              }
            }),
            // An open conflict means this commit is not fully taken in yet.
            lastSync:
              remainingConflicts > 0 ||
              (input.keepActiveDraft &&
                isOtherDraftActive(project, input.report))
                ? project.sourceData.ufo.lastSync
                : {
                    owner: input.report.target.owner,
                    repo: input.report.target.repo,
                    ref: input.report.target.ref,
                    commitSha: input.report.remoteHeadSha,
                    syncedAt: timestamp,
                  },
          }
        : project.sourceData?.ufo,
    },
    updatedAt: timestamp,
  })

  return { appliedCount, remainingConflicts }
}
