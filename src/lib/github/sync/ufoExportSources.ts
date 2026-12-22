import { UFO_FONT_LEVEL_FILE_NAMES } from '@/lib/fontFormats/ufoFileNames'
import type { GitHubSyncTarget } from '@/lib/github/sync/types'
import type {
  KumikoGlyphLayerRecord,
  KumikoGlyphMetadataRecord,
  KumikoGlyphRecord,
  KumikoProjectRecord,
} from '@/lib/project/kumikoProjectTypes'
import type { DesignspaceSourceOut } from '@/lib/fontFormats/designspace'
import { isAddedSourceId } from '@/font/firstMaster'
import { fontInfoToUfoFontInfo } from '@/lib/fontFormats/fontInfoSettings'
import { selectUfoFeatureText } from '@/lib/openTypeFeatures'
import { userNameToFileName } from '@/lib/fontFormats/ufoFileNames'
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
  openTypeFeatures: project.openTypeFeatures,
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

// `fontinfoExtra` preserves fields Kumiko does not edit, but it must not mask
// fields the user *does* edit. Keep the source's style name (Kumiko has no UI
// for it) while letting the canonical project settings replace their matching
// UFO fields.
export const buildMergedUfoFontInfo = (
  project: KumikoProjectRecord,
  source: KumikoProjectUfoSource,
  fontInfoName: string
) => {
  const generated = buildUfoFontInfoFromProject(project, fontInfoName)
  if (!source.fontinfoExtra) {
    return generated
  }
  const { styleName, ...generatedWithoutStyleName } = generated
  return {
    ...source.fontinfoExtra,
    ...generatedWithoutStyleName,
    styleName: source.fontinfoExtra.styleName ?? styleName,
  }
}

export const makeUniqueUfoDir = (
  name: string,
  usedNames: Set<string>,
  fallback = 'font'
) => {
  const fileBase = Array.from((name || fallback).trim() || fallback, (char) =>
    char.charCodeAt(0) < 32 || /[<>:"/\\|?*]/.test(char) ? '_' : char
  ).join('')
  let fileName = `${fileBase}.ufo`
  let suffix = 2
  while (usedNames.has(fileName.toLowerCase())) {
    fileName = `${fileBase}-${suffix}.ufo`
    suffix += 1
  }
  usedNames.add(fileName.toLowerCase())
  return fileName
}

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

// Source file names are relative to the designspace, UFO paths to the repo.
const findImportedSource = (
  project: KumikoProjectRecord,
  ufo: KumikoProjectUfoSource
) => {
  const { designspace, designspacePath } = project.sourceData?.ufo ?? {}
  const sources = designspace?.sources.filter(({ layer }) => !layer) ?? []
  const baseDir = dirname(designspacePath ?? '')
  return (
    sources.find(
      ({ filename }) => joinRelativePath(baseDir, filename) === ufo.relativePath
    ) ??
    // An import goes by the folder name alone.
    sources.find(
      ({ filename }) => basename(filename) === basename(ufo.relativePath)
    )
  )
}

// A master added in Kumiko to a project that came from UFO files. Its UFO has
// the id of the master.
export const findAddedMaster = (project: KumikoProjectRecord, ufoId: string) =>
  isAddedSourceId(ufoId) ? project.sources?.[ufoId] : undefined

// The file such a master will be written to, until a commit records it.
export const listNewMasterUfos = (
  project: KumikoProjectRecord
): KumikoProjectUfoSource[] => {
  const ufos = project.sourceData?.ufo?.ufos ?? []
  const [first] = ufos
  if (!first) return []
  const usedNames = new Set(
    ufos.map(({ relativePath }) => basename(relativePath).toLowerCase())
  )
  return Object.values(project.sources ?? {})
    .filter(
      ({ id }) => isAddedSourceId(id) && !ufos.some(({ ufoId }) => ufoId === id)
    )
    .map((source) => ({
      ufoId: source.id,
      relativePath: joinRelativePath(
        dirname(first.relativePath),
        makeUniqueUfoDir(source.name || source.id, usedNames)
      ),
      defaultLayerId: DEFAULT_UFO_LAYER_ID,
      layers: [
        { layerId: DEFAULT_UFO_LAYER_ID, glyphDir: DEFAULT_UFO_GLYPH_DIR },
      ],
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

const findSourceNamed = (project: KumikoProjectRecord, name: string) => {
  const sources = Object.values(project.sources ?? {})
  return (
    sources.find((source) => source.id === name) ??
    sources.find((source) => source.name === name)
  )
}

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
  const importedSource = findImportedSource(project, source)
  if (importedSource) {
    return {
      filename: importedSource.filename,
      name: importedSource.name,
      styleName: importedSource.styleName,
      location:
        (
          findAddedMaster(project, source.ufoId) ??
          findSourceNamed(project, importedSource.name)
        )?.location ?? importedSource.location,
    }
  }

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
    ({ id }) => !isAddedSourceId(id)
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
  const added = findAddedMaster(project, source.ufoId)
  if (added) return added.id
  const designspaceSource = findImportedSource(project, source)
  return designspaceSource
    ? (findSourceNamed(project, designspaceSource.name)?.id ??
        designspaceSource.name)
    : source.defaultLayerId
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
  return sources?.length
    ? [
        ...sources.filter(
          ({ ufoId }) =>
            !isAddedSourceId(ufoId) || findAddedMaster(project, ufoId)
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
    Object.keys(project.sources ?? {}).some(isAddedSourceId)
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
  const sources = Object.values(project.sources ?? {})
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

// Generic over the layer payload so the metadata-only scan can resolve the same
// layer the export would pick, without loading geometry.
export const selectLayerForUfo = <T>(
  glyph: { layers: Record<string, T>; layerOrder: string[] },
  defaultLayerId: string
): T | undefined =>
  glyph.layers[defaultLayerId] ??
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
