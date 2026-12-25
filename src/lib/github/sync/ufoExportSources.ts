import { UFO_FONT_LEVEL_FILE_NAMES } from '@/lib/fontFormats/ufoFileNames'
import type { GitHubSyncTarget } from '@/lib/github/sync/types'
import type {
  KumikoGlyphLayerRecord,
  KumikoGlyphMetadataRecord,
  KumikoGlyphRecord,
  KumikoProjectRecord,
} from '@/lib/project/kumikoProjectTypes'
import {
  isAtDesignspaceDefault,
  type DesignspaceSourceOut,
} from '@/lib/fontFormats/designspace'
import { readProjectDesignspace } from '@/lib/fontFormats/designspaceAxisNames'
import { isAddedSourceId } from '@/font/firstMaster'
import { findMasterOfUfo } from '@/font/fontGuidelines'
import { listSourcesWithKerning } from '@/font/layerSources'
import { writeUfoFontGuidelines } from '@/lib/fontFormats/ufoGuidelines'
import { fontInfoToUfoFontInfo } from '@/lib/fontFormats/fontInfoSettings'
import { selectUfoFeatureText } from '@/lib/openTypeFeatures'
import { upgradeRawFeatureRules } from '@/lib/openTypeFeatures/upgradeRawFeatureRules'
import { userNameToFileName } from '@/lib/fontFormats/ufoFileNames'
import { matchDesignspaceSources } from '@/lib/fontFormats/designspaceSources'
import { isUfoBackgroundLayer } from '@/lib/fontFormats/ufoFontData'
import {
  basename,
  dirname,
  joinRelativePath,
} from '@/lib/fontFormats/ufoWorkspace'
import type { UfoLayerRecord } from '@/lib/fontFormats/ufoTypes'
import { kumikoGlyphRecordToGlyphMetadata } from '@/lib/project/kumikoFontDataAdapter'
import type { FontData, FontSource } from '@/domain'

const GENERIC_UFO_ID = 'font-export'
export const DEFAULT_UFO_LAYER_ID = 'public.default'
export const DEFAULT_UFO_GLYPH_DIR = 'glyphs'

export type KumikoProjectUfoSource = NonNullable<
  NonNullable<NonNullable<KumikoProjectRecord['sourceData']>['ufo']>['ufos']
>[number]

export const makeProjectFontDataFromMetadata = (
  project: KumikoProjectRecord,
  glyphs: KumikoGlyphMetadataRecord[]
): FontData => ({
  glyphs: Object.fromEntries(
    glyphs.map((glyph) => [
      glyph.glyphId,
      kumikoGlyphRecordToGlyphMetadata(glyph),
    ])
  ),
  glyphOrder: project.glyphOrder,
  fontInfo: project.fontInfo,
  unitsPerEm: project.unitsPerEm,
  axes: project.axes,
  sources: project.sources,
  exportInstances: project.exportInstances,
  openTypeFeatures:
    project.openTypeFeatures &&
    upgradeRawFeatureRules(project.openTypeFeatures),
  kerningGroups: project.kerningGroups,
  kerningPairs: project.kerningPairs,
  kerningPairsByMaster: project.kerningPairsByMaster,
  verticalKerningPairs: project.verticalKerningPairs,
  verticalKerningPairsByMaster: project.verticalKerningPairsByMaster,
  statusDefinitions: project.statusDefinitions,
  settings: project.settings,
  lineMetricsHorizontalLayout: project.lineMetricsHorizontalLayout,
})

const buildUfoFontInfoFromProject = (
  project: KumikoProjectRecord,
  fontInfoName: string
): Record<string, unknown> => ({
  ...fontInfoToUfoFontInfo(
    project.fontInfo,
    fontInfoName,
    project.unitsPerEm ?? 1000
  ),
  ...(project.lineMetricsHorizontalLayout?.ascender
    ? { ascender: project.lineMetricsHorizontalLayout.ascender.value }
    : {}),
  ...(project.lineMetricsHorizontalLayout?.descender
    ? { descender: project.lineMetricsHorizontalLayout.descender.value }
    : {}),
  ...(project.lineMetricsHorizontalLayout?.xHeight
    ? { xHeight: project.lineMetricsHorizontalLayout.xHeight.value }
    : {}),
  ...(project.lineMetricsHorizontalLayout?.capHeight
    ? { capHeight: project.lineMetricsHorizontalLayout.capHeight.value }
    : {}),
})

// The UFO that the font info, kerning and features of the project are from.
export const getDefaultUfoSource = (
  project: KumikoProjectRecord,
  ufos: KumikoProjectUfoSource[]
): KumikoProjectUfoSource | undefined => {
  const { designspace } = project.sourceData?.ufo ?? {}
  if (!designspace) return ufos[0]
  const all = listDesignspaceMasters(project).filter(
    ({ ufo }) => !isBraceUfo(ufo)
  )
  // Import gives each of the others its own pairs. That stays true when the
  // axis gets another default.
  const unlisted = all.filter(
    ({ sourceId }) => !project.kerningPairsByMaster?.[sourceId]
  )
  const masters = unlisted.length > 0 ? unlisted : all
  const { ufo } =
    masters.find(({ source }) =>
      isAtDesignspaceDefault(designspace, source.location)
    ) ??
    masters[0] ??
    {}
  return ufos.find(({ ufoId }) => ufoId === ufo?.ufoId) ?? ufos[0]
}

const isSameValue = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right)

// The project has the font info of one master. The others follow it where they
// said the same, and keep what is their own.
const mergeUfoFontInfo = (
  project: KumikoProjectRecord,
  source: KumikoProjectUfoSource,
  fontInfoName: string
): Record<string, unknown> => {
  const generated = buildUfoFontInfoFromProject(project, fontInfoName)
  if (!source.fontinfoExtra) {
    return generated
  }
  const own = source.fontinfoExtra
  const { styleName, ...shared } = generated
  const first = getDefaultUfoSource(
    project,
    project.sourceData?.ufo?.ufos ?? []
  )
  const former = first?.fontinfoExtra ?? {}
  const isOwn = (key: string) =>
    first?.ufoId !== source.ufoId &&
    !isSameValue(own[key], former[key]) &&
    !(source.isAddedMaster && own[key] === undefined)
  return {
    ...own,
    ...Object.fromEntries(
      Object.entries(shared).filter(([key]) => !isOwn(key))
    ),
    styleName: own.styleName ?? styleName,
  }
}

export const buildMergedUfoFontInfo = (
  project: KumikoProjectRecord,
  source: KumikoProjectUfoSource,
  fontInfoName: string
) =>
  writeUfoFontGuidelines(
    mergeUfoFontInfo(project, source, fontInfoName),
    findMasterOfUfo(project.sources, source.ufoId)?.guidelines,
    source.fontinfoExtra
  )

export const makeUniqueUfoDir = (
  name: string,
  usedNames: Set<string>,
  extension = '.ufo'
) => {
  const fileBase = Array.from(name.trim() || 'font', (char) =>
    char.charCodeAt(0) < 32 || /[<>:"/\\|?*]/.test(char) ? '_' : char
  ).join('')
  let fileName = `${fileBase}${extension}`
  let suffix = 2
  while (usedNames.has(fileName.toLowerCase())) {
    fileName = `${fileBase}-${suffix}${extension}`
    suffix += 1
  }
  usedNames.add(fileName.toLowerCase())
  return fileName
}

// Its outlines are layers of the glyphs that have one there, not a master.
export const isBraceUfo = ({
  relativePath,
}: Pick<KumikoProjectUfoSource, 'relativePath'>) =>
  /\.brace\.ufo$/i.test(relativePath)

// Projects that did not start as UFOs write one per source, named after it.
export const getSourceUfoId = (source: FontSource) => source.ufoId ?? source.id

export const getGenericExportSources = (
  project: KumikoProjectRecord
): Array<{
  source: KumikoProjectUfoSource
  designspaceSource?: DesignspaceSourceOut
}> => {
  const projectSources = Object.values(project.sources ?? {})
  const usedNames = new Set<string>()
  if (projectSources.length > 1) {
    return projectSources.map((source) => {
      const relativePath = makeUniqueUfoDir(source.name || source.id, usedNames)
      return {
        source: {
          ufoId: getSourceUfoId(source),
          relativePath,
          defaultLayerId: source.id,
          layers: [
            {
              layerId: DEFAULT_UFO_LAYER_ID,
              glyphDir: DEFAULT_UFO_GLYPH_DIR,
            },
          ],
          contents: {},
          glyphOrder: project.glyphOrder,
          metainfo: null,
          fontinfoExtra: null,
          libExtra: null,
          groupsExtra: null,
          kerningExtra: null,
        },
        designspaceSource: {
          filename: relativePath,
          name: source.name || source.id,
          styleName: source.name || source.id,
          location: source.location,
        },
      }
    })
  }

  const onlySource = projectSources[0]
  return [
    {
      source: {
        ufoId: onlySource ? getSourceUfoId(onlySource) : GENERIC_UFO_ID,
        relativePath: makeUniqueUfoDir(
          project.title || project.projectId,
          usedNames
        ),
        defaultLayerId: onlySource?.id ?? DEFAULT_UFO_LAYER_ID,
        layers: [
          {
            layerId: DEFAULT_UFO_LAYER_ID,
            glyphDir: DEFAULT_UFO_GLYPH_DIR,
          },
        ],
        contents: {},
        glyphOrder: project.glyphOrder,
        metainfo: null,
        fontinfoExtra: null,
        libExtra: null,
        groupsExtra: null,
        kerningExtra: null,
      },
    },
  ]
}

// The masters of an imported designspace with the UFO each one is written to.
export const listDesignspaceMasters = (
  project: Pick<KumikoProjectRecord, 'axes' | 'sources' | 'sourceData'>
) => {
  const { designspace, designspacePath, ufos } = project.sourceData?.ufo ?? {}
  if (!designspace || !ufos?.length) return []
  const named = readProjectDesignspace(project)!.sources
  return matchDesignspaceSources(designspace, ufos, designspacePath).map(
    (match) => {
      const master =
        project.sources?.[match.sourceId] ??
        // Written by Kumiko, so its id is not made from its name.
        (match.isDefaultLayer
          ? Object.values(project.sources ?? {}).find(
              (source) => getSourceUfoId(source) === match.ufo.ufoId
            )
          : undefined)
      return {
        ...match,
        // The source itself may still have the names axes had when it was read.
        location: named[designspace.sources.indexOf(match.source)].location,
        sourceId: master?.id ?? match.sourceId,
        master,
        // Older versions could import another folder of the same name.
        ufo: ufos.find(({ ufoId }) => ufoId === master?.ufoId) ?? match.ufo,
      }
    }
  )
}

const isImportedSource = (
  project: KumikoProjectRecord,
  { id, ufoId }: FontSource
) =>
  !isAddedSourceId(id) ||
  Boolean(ufoId) ||
  listDesignspaceMasters(project).some(({ sourceId }) => sourceId === id)

// A master added in Kumiko to a project that came from UFO files. Its UFO has
// the id of the master.
export const findAddedMaster = (
  project: KumikoProjectRecord,
  ufoId: string
) => {
  const source = project.sources?.[ufoId]
  if (!source) return undefined
  const ufo = project.sourceData?.ufo?.ufos?.find(
    (item) => item.ufoId === ufoId
  )
  const isAdded = ufo ? ufo.isAddedMaster : !isImportedSource(project, source)
  return isAdded ? source : undefined
}

// The file such a master will be written to, until a commit records it.
export const listNewMasterUfos = (
  project: KumikoProjectRecord
): KumikoProjectUfoSource[] => {
  const ufos = project.sourceData?.ufo?.ufos ?? []
  const [first] = ufos
  if (!first) return []
  const defaultLayer =
    first.layers.find(({ layerId }) => layerId === first.defaultLayerId) ??
    first.layers[0]
  const usedNames = new Set(
    [
      ...ufos.map(({ relativePath }) => basename(relativePath)),
      ...listDesignspaceMasters(project).map(({ name }) => `${name}.ufo`),
    ].map((name) => name.toLowerCase())
  )
  return Object.values(project.sources ?? {})
    .filter(
      ({ id }) =>
        findAddedMaster(project, id) && !ufos.some(({ ufoId }) => ufoId === id)
    )
    .map((source) => ({
      ufoId: source.id,
      isAddedMaster: true,
      relativePath: joinRelativePath(
        dirname(first.relativePath),
        makeUniqueUfoDir(source.name || source.id, usedNames)
      ),
      defaultLayerId: first.defaultLayerId,
      layers: first.layers.filter(
        (layer) =>
          layer === defaultLayer || isUfoBackgroundLayer(layer, defaultLayer)
      ),
      contents: {},
      backgroundContents: {},
      glyphOrder: project.glyphOrder,
      metainfo: first.metainfo,
      fontinfoExtra: { styleName: source.name || source.id },
      libExtra: null,
      groupsExtra: null,
      kerningExtra: null,
      textStyle: first.textStyle,
    }))
}

// Masters deleted since their UFO was sent. Kumiko made it, so it goes too.
export const listDeletedMasterUfos = (project: KumikoProjectRecord) =>
  (project.sourceData?.ufo?.ufos ?? []).filter(
    ({ ufoId, isAddedMaster }) => isAddedMaster && !project.sources?.[ufoId]
  )

export interface SentMasters {
  // Added masters, and others the designspace did not list before.
  ufos: Array<{
    source: KumikoProjectUfoSource
    designspaceSource?: DesignspaceSourceOut
  }>
  removedUfoIds: string[]
  designspacePath?: string
}

// What the project knows about its files once a commit holds the added masters
// and no longer holds the deleted ones. The project may have changed
// while the commit was sent, so names come from what was sent.
export const withAddedMastersRecorded = (
  project: KumikoProjectRecord,
  sent: SentMasters,
  writtenPaths: readonly string[]
): KumikoProjectRecord => {
  const ufo = project.sourceData?.ufo
  if (!ufo?.ufos?.length) return project
  const removed = new Set(sent.removedUfoIds)
  const known = new Set(ufo.ufos.map(({ ufoId }) => ufoId))
  const written = sent.ufos
    .map(({ source }) => source)
    .filter(
      ({ ufoId, isAddedMaster, relativePath }) =>
        isAddedMaster &&
        !known.has(ufoId) &&
        writtenPaths.some((path) => path.startsWith(`${relativePath}/`))
    )
  const ufos = [...ufo.ufos, ...written].filter(
    ({ ufoId }) => !removed.has(ufoId)
  )
  const record = (
    changes: Partial<NonNullable<typeof ufo>>
  ): KumikoProjectRecord => ({
    ...project,
    sourceData: { ...project.sourceData, ufo: { ...ufo, ufos, ...changes } },
  })
  const { designspacePath } = sent
  const recorded = new Set(ufos.map(({ ufoId }) => ufoId))
  const deleted = new Set(
    listDesignspaceMasters(project)
      .filter((master) => removed.has(master.ufo.ufoId))
      .map(({ source }) => source)
  )
  const added = sent.ufos.flatMap(({ source, designspaceSource }) =>
    designspaceSource && recorded.has(source.ufoId) ? [designspaceSource] : []
  )
  const isAdded =
    writtenPaths.includes(designspacePath ?? '') &&
    sent.ufos.some(
      ({ source, designspaceSource }) =>
        designspaceSource && source.isAddedMaster && recorded.has(source.ufoId)
    )
  if (deleted.size === 0 && !isAdded) {
    return record({})
  }
  const named = readProjectDesignspace(project)
  return record({
    designspacePath,
    designspace: {
      axes: [],
      ...named,
      sources: [
        ...(named?.sources ?? []).filter(
          (_, index) => !deleted.has(ufo.designspace!.sources[index])
        ),
        ...(isAdded ? added : []),
      ],
    },
  })
}

const findOwnMaster = (project: KumikoProjectRecord, ufoId: string) =>
  listDesignspaceMasters(project).find(
    (item) => item.isDefaultLayer && item.ufo.ufoId === ufoId
  )

export const toDesignspaceFilename = (
  project: KumikoProjectRecord,
  path: string
) => {
  const from = dirname(resolveDesignspacePath(project) ?? '')
    .split('/')
    .filter(Boolean)
  const to = path.split('/')
  let shared = 0
  while (shared < from.length && from[shared] === to[shared]) shared += 1
  return [...from.slice(shared).map(() => '..'), ...to.slice(shared)].join('/')
}

export const getProjectDesignspaceSource = (
  project: KumikoProjectRecord,
  source: KumikoProjectUfoSource,
  index: number
): DesignspaceSourceOut | undefined => {
  const added = findAddedMaster(project, source.ufoId)
  if (added) {
    return {
      filename: toDesignspaceFilename(project, source.relativePath),
      // The name becomes the id when this is imported, so it has to be unique.
      name: basename(source.relativePath).replace(/\.ufo$/i, ''),
      styleName: added.name || added.id,
      location: added.location,
    }
  }

  const projectSource = Object.values(project.sources ?? {}).filter(
    ({ id }) => !findAddedMaster(project, id)
  )[index]
  if (!projectSource) {
    return undefined
  }

  return {
    filename: toDesignspaceFilename(project, source.relativePath),
    name: projectSource.name || projectSource.id,
    styleName: projectSource.name || projectSource.id,
    location: projectSource.location,
  }
}

export const getCanonicalLayerIdForUfo = (
  project: KumikoProjectRecord,
  source: KumikoProjectUfoSource
) => {
  return (
    findAddedMaster(project, source.ufoId)?.id ??
    findOwnMaster(project, source.ufoId)?.sourceId ??
    source.defaultLayerId
  )
}

export const getUfoSource = (
  project: KumikoProjectRecord,
  activeUfoId: string,
  sourceOverride?: KumikoProjectUfoSource
) => {
  const source =
    sourceOverride ??
    project.sourceData?.ufo?.ufos?.find(
      (candidate) => candidate.ufoId === activeUfoId
    ) ??
    listNewMasterUfos(project).find(({ ufoId }) => ufoId === activeUfoId) ??
    getGenericExportSources(project).find(
      (candidate) => candidate.source.ufoId === activeUfoId
    )?.source
  if (!source) {
    throw new Error('找不到目前 UFO 的 metadata')
  }
  const defaultLayer =
    source.layers.find((layer) => layer.layerId === source.defaultLayerId) ??
    source.layers[0] ??
    ({ layerId: 'public.default', glyphDir: 'glyphs' } satisfies UfoLayerRecord)
  return {
    source,
    defaultLayer,
    canonicalLayerId: getCanonicalLayerIdForUfo(project, source),
  }
}

// The layer remote content lands in. A single-UFO import keys its layer by UFO
// id rather than by UFO layer name, so writing to the canonical name would grow
// a second layer beside the one being edited.
export const resolvePulledLayerId = (
  project: KumikoProjectRecord,
  source: KumikoProjectUfoSource,
  existingLayers: Record<string, unknown> | null | undefined
) => {
  const canonicalLayerId = getCanonicalLayerIdForUfo(project, source)
  if (existingLayers?.[canonicalLayerId]) {
    return canonicalLayerId
  }
  return (existingLayers ?? project.sources)?.[source.ufoId]
    ? source.ufoId
    : canonicalLayerId
}

// Masters listed in the lib of a UFO that has none of their files.
export const listMastersWithoutUfo = (project: KumikoProjectRecord) => {
  const written = new Set(
    listProjectUfoSources(project).map(
      ({ ufoId }) => findMasterOfUfo(project.sources, ufoId)?.id
    )
  )
  return listSourcesWithKerning(project.sources ?? undefined).filter(
    ({ id }) => !written.has(id)
  )
}

// Kerning plists stay out of repos that never had them and still have no
// kerning data, so importing a plain UFO does not grow new files. Shared by the
// commit and report paths so the two can never disagree on the file set.
// The designspace lives beside the .ufo folders rather than inside one, so it is
// tracked as its own font-level path.
// Every UFO the project writes. Source-backed projects list them explicitly;
// projects without UFO source metadata get the generic single-UFO projection.
export const listProjectUfoSources = (
  project: KumikoProjectRecord
): KumikoProjectUfoSource[] => {
  const sources = project.sourceData?.ufo?.ufos
  // Without a master here, a UFO would get the outlines of another one.
  const listed = new Set(
    listDesignspaceMasters(project)
      .filter(
        ({ isDefaultLayer, master, ufo }) =>
          isDefaultLayer && (master || isBraceUfo(ufo))
      )
      .map(({ ufo }) => ufo.ufoId)
  )
  return sources?.length
    ? [
        ...sources.filter(({ ufoId, isAddedMaster }) =>
          isAddedMaster
            ? project.sources?.[ufoId]
            : listed.size === 0 || listed.has(ufoId)
        ),
        ...listNewMasterUfos(project),
      ]
    : getGenericExportSources(project).map((entry) => entry.source)
}

// Reads a glyph's per-master git baseline, falling back to the pre-migration
// scalar so records written before the split still compare correctly.
export const readGlyphBaselineFor = (
  glyph: Pick<KumikoGlyphRecord, 'sourceData'>,
  ufoId: string,
  primaryUfoId: string
): string | null => {
  const source = readGlyphUfoSource(glyph)
  const byUfoId = source.remoteBlobShaByUfoId ?? null
  if (byUfoId && ufoId in byUfoId) {
    return byUfoId[ufoId] ?? null
  }
  return ufoId === primaryUfoId ? (source.remoteBlobSha ?? null) : null
}

export const resolveDesignspacePath = (
  project: KumikoProjectRecord
): string | null => {
  const { designspacePath, ufos } = project.sourceData?.ufo ?? {}
  if (designspacePath) {
    return designspacePath
  }
  const hasAddedMaster =
    Boolean(ufos?.length) &&
    Object.keys(project.sources ?? {}).some((id) =>
      findAddedMaster(project, id)
    )
  if (project.sourceFormat !== 'designspace' && !hasAddedMaster) {
    return null
  }
  const name = (project.title || project.projectId).replace(/[\\/]/g, '_')
  return joinRelativePath(
    dirname(ufos?.[0]?.relativePath ?? ''),
    `${name}.designspace`
  )
}

// The kerning pairs a given UFO package should carry: the source (master)
// that came from this UFO keeps its own set; the default UFO (no by-master
// entry) carries the canonical pairs.
const resolveUfoPairsForOrientation = (
  project: KumikoProjectRecord,
  ufoId: string,
  orientation: 'horizontal' | 'vertical'
) => {
  const byMaster =
    orientation === 'vertical'
      ? project.verticalKerningPairsByMaster
      : project.kerningPairsByMaster
  const sources = listSourcesWithKerning(project.sources ?? undefined)
  const ownEntry = sources.find(
    (fontSource) =>
      getSourceUfoId(fontSource) === ufoId && byMaster?.[fontSource.id]
  )
  if (ownEntry && byMaster) {
    return byMaster[ownEntry.id]
  }
  // A non-default master (identified by its horizontal entry) must not inherit
  // the canonical set: projects saved before an orientation existed have no
  // entry for it, and writing the default master's pairs into every UFO is
  // exactly the clobbering per-master data exists to prevent.
  const isNonDefaultMaster = sources.some(
    (fontSource) =>
      getSourceUfoId(fontSource) === ufoId &&
      project.kerningPairsByMaster?.[fontSource.id]
  )
  if (isNonDefaultMaster) {
    return []
  }
  return orientation === 'vertical'
    ? project.verticalKerningPairs
    : project.kerningPairs
}

export const resolveUfoKerningPairs = (
  project: KumikoProjectRecord,
  ufoId: string
) => resolveUfoPairsForOrientation(project, ufoId, 'horizontal')

export const resolveUfoVerticalKerningPairs = (
  project: KumikoProjectRecord,
  ufoId: string
) => resolveUfoPairsForOrientation(project, ufoId, 'vertical')

export const shouldSkipUfoKerningFiles = (
  project: KumikoProjectRecord,
  source: KumikoProjectUfoSource
) => {
  const hasKerningData =
    (project.kerningGroups?.length ?? 0) > 0 ||
    (resolveUfoKerningPairs(project, source.ufoId)?.length ?? 0) > 0
  const hadKerningContent =
    Object.keys(source.groupsExtra ?? {}).length > 0 ||
    Object.keys(source.kerningExtra ?? {}).length > 0
  return !hasKerningData && !hadKerningContent
}

export const listLocalUfoFontLevelFileNames = (
  project: KumikoProjectRecord,
  source: KumikoProjectUfoSource
): string[] => {
  const skipKerning = shouldSkipUfoKerningFiles(project, source)
  const hasFeatures =
    selectUfoFeatureText(makeProjectFontDataFromMetadata(project, [])) !== null
  return UFO_FONT_LEVEL_FILE_NAMES.filter((name) => {
    if (skipKerning && (name === 'groups.plist' || name === 'kerning.plist')) {
      return false
    }
    if (name === 'features.fea') {
      return hasFeatures
    }
    return true
  })
}

export const resolveKumikoSyncTarget = (
  project: KumikoProjectRecord
): GitHubSyncTarget | null => {
  if (project.sourceData?.ufo?.lastSync) {
    return project.sourceData.ufo.lastSync
  }
  if (!project.githubSource) {
    return null
  }
  return {
    owner: project.githubSource.owner,
    repo: project.githubSource.repo,
    ref: project.githubSource.ref,
    commitSha: project.githubSource.commitSha ?? null,
    syncedAt: project.createdAt,
  }
}

export const readGlyphUfoSource = (
  glyph: Pick<KumikoGlyphRecord, 'sourceData'>
) => glyph.sourceData?.ufo ?? {}

export const readLayerUfoSource = (layer: KumikoGlyphLayerRecord | undefined) =>
  layer?.sourceData?.ufo ?? {}

type MasterLayer = Pick<KumikoGlyphLayerRecord, 'type' | 'associatedMasterId'>

export interface UfoLayerIds {
  canonicalLayerId: string
  ufoId: string
}

// None where the glyph is not drawn in the master that this UFO holds.
export const findLayerOfUfo = <T extends MasterLayer>(
  layers: Record<string, T>,
  { canonicalLayerId, ufoId }: UfoLayerIds
): T | undefined =>
  layers[canonicalLayerId] ??
  layers[ufoId] ??
  Object.values(layers).find(
    ({ type, associatedMasterId }) =>
      (type ?? 'master') === 'master' && associatedMasterId === canonicalLayerId
  )

// Generic over the layer payload so the metadata-only scan can resolve the same
// layer the export would pick, without loading geometry. A UFO also takes glyphs
// that no master has, and their layer can have any id.
export const selectLayerForUfo = <T extends MasterLayer>(
  glyph: { layers: Record<string, T>; layerOrder: string[] },
  ids: UfoLayerIds
): T | undefined =>
  findLayerOfUfo(glyph.layers, ids) ??
  glyph.layerOrder.map((layerId) => glyph.layers[layerId]).find(Boolean) ??
  Object.values(glyph.layers)[0]

// The single rule for glyphId → .glif file name. Anything that needs to name a
// glyph file must go through here, or two call sites will derive different names
// for the same glyph and the difference reads as a rename.
export const makeContents = (
  project: KumikoProjectRecord,
  glyphs: Array<Pick<KumikoGlyphRecord, 'glyphId' | 'sourceData'>>,
  activeUfoId: string,
  sourceOverride?: KumikoProjectUfoSource
) => {
  const { source } = getUfoSource(project, activeUfoId, sourceOverride)
  const usedFileNames = new Set(
    Object.values(source.contents).map((fileName) => fileName.toLowerCase())
  )
  // A glyph can be filed differently in each master, so what this UFO says wins
  // over the one name the glyph carries.
  const takenFileNames = new Set(
    glyphs.flatMap(
      ({ glyphId }) => source.contents[glyphId]?.toLowerCase() ?? []
    )
  )
  const contents: Record<string, string> = {}
  for (const glyph of glyphs) {
    const own = readGlyphUfoSource(glyph).fileName
    const fileName =
      source.contents[glyph.glyphId] ??
      (own && !takenFileNames.has(own.toLowerCase())
        ? own
        : userNameToFileName(glyph.glyphId, usedFileNames, '.glif'))
    takenFileNames.add(fileName.toLowerCase())
    usedFileNames.add(fileName.toLowerCase())
    contents[glyph.glyphId] = fileName
  }
  return contents
}

// Where each glyph's background is filed. One without a file yet takes its
// glyph's name unless another background is already using it.
export const makeBackgroundContents = (
  source: KumikoProjectUfoSource,
  glyphDir: string,
  contents: Record<string, string>,
  glyphIds: Iterable<string>
) => {
  const known = source.backgroundContents?.[glyphDir]
  if (!known) {
    return contents
  }
  const used = new Set(
    Object.values(known).map((fileName) => fileName.toLowerCase())
  )
  const result: Record<string, string> = {}
  for (const glyphId of glyphIds) {
    const preferred = contents[glyphId]
    const fileName =
      known[glyphId] ??
      (preferred && !used.has(preferred.toLowerCase())
        ? preferred
        : userNameToFileName(glyphId, used, '.glif'))
    used.add(fileName.toLowerCase())
    result[glyphId] = fileName
  }
  return result
}
