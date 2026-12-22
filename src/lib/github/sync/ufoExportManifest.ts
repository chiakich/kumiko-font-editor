import {
  serializeDesignspace,
  type DesignspaceRule,
  type DesignspaceSourceOut,
} from '@/lib/fontFormats/designspace'
import {
  listBracketAlternates,
  type BracketAlternate,
} from '@/lib/fontFormats/bracketAlternates'
import { buildUfoLibFromFontData } from '@/lib/fontFormats/fontInfoSettings'
import { selectUfoFeatureText } from '@/lib/openTypeFeatures'
import { userNameToFileName } from '@/lib/fontFormats/ufoFileNames'
import {
  basename,
  dirname,
  joinRelativePath,
} from '@/lib/fontFormats/ufoWorkspace'
import { serializeUfoKerning } from '@/lib/fontFormats/ufoKerning'
import { isUfoBackgroundLayer } from '@/lib/fontFormats/ufoFormat'
import type {
  UfoGlyphRecord,
  UfoLayerRecord,
  UfoMetadataRecord,
} from '@/lib/fontFormats/ufoTypes'
import {
  listKumikoGlyphExportScanForProject,
  loadKumikoProjectRecord,
  loadKumikoGlyphRecords,
  makeKumikoGlyphKey,
} from '@/lib/project/kumikoProjectPersistence'
import type {
  KumikoGlyphMetadataRecord,
  KumikoGlyphRecord,
  KumikoGlyphSpecialLayerMetadata,
  KumikoProjectRecord,
} from '@/lib/project/kumikoProjectTypes'
import {
  DEFAULT_UFO_GLYPH_DIR,
  DEFAULT_UFO_LAYER_ID,
  buildMergedUfoFontInfo,
  findAddedMaster,
  getCanonicalLayerIdForUfo,
  getGenericExportSources,
  getProjectDesignspaceSource,
  getUfoSource,
  isBraceUfo,
  listDesignspaceMasters,
  listProjectUfoSources,
  makeBackgroundContents,
  makeContents,
  makeProjectFontDataFromMetadata,
  makeUniqueUfoDir,
  resolveDesignspacePath,
  resolveUfoKerningPairs,
  resolveUfoVerticalKerningPairs,
  selectLayerForUfo,
  type KumikoProjectUfoSource,
} from '@/lib/github/sync/ufoExportSources'
import { toUfoGlyphRecord } from '@/lib/github/sync/ufoGlyphRecords'
import { kumikoGlyphRecordToGlyphData } from '@/lib/project/kumikoFontDataAdapter'
import { locationKey } from '@/font/designspaceLocation'
import type { FontAxis } from '@/domain'

export interface KumikoUfoExportLayer {
  layer: UfoLayerRecord
  glyphs: UfoGlyphRecord[]
}

export interface KumikoUfoExportUfo {
  metadata: UfoMetadataRecord
  layers: KumikoUfoExportLayer[]
}

export interface KumikoUfoExportManifestUfo {
  source: KumikoProjectUfoSource
  metadata: UfoMetadataRecord
  defaultLayer: UfoLayerRecord
  contents: Record<string, string>
  // Glyph → file by folder, for every layer that holds glyphs.
  contentsByDir: Record<string, Record<string, string>>
  glyphIds: string[]
  // The subset of glyphIds whose canonical layer for this UFO carries a
  // background. Both projections read it so the path listing and the file
  // stream can never disagree on which background .glif files exist.
  backgroundGlyphIds: Set<string>
  canonicalLayerId: string
  // Set where each glyph keeps the layer of this UFO under an id of its own.
  layerIds?: Record<string, string>
  extraGlyphs?: KumikoUfoExportExtraGlyph[]
  designspaceSource?: DesignspaceSourceOut
}

export interface KumikoUfoExportManifest {
  // Older versions pulled some outlines into a layer that is no master.
  hasMisplacedOutlines: boolean
  project: KumikoProjectRecord
  ufos: KumikoUfoExportManifestUfo[]
  totalGlyphs: number
  designspace?: {
    relativePath: string
    text: string
  } | null
}

export interface KumikoUfoExportStateUpdate {
  activeUfoId: string
  glyphId: string
  fileName: string
  sourceHash: string | null
}

export interface KumikoUfoExportExtraGlyph {
  glyphId: string
  layerId: string
  glyphName: string
  fileName: string
}

interface KumikoUfoExportSourceEntry {
  source: KumikoProjectUfoSource
  designspaceSource?: DesignspaceSourceOut
  layerIds?: Record<string, string>
}

const makeBraceUfoId = (glyphId: string, layerId: string) =>
  `brace:${glyphId}:${layerId}`

const makeBracketExtraGlyphs = (
  alternates: BracketAlternate[],
  masterId: string,
  contents: Record<string, string>
): KumikoUfoExportExtraGlyph[] => {
  const usedFileNames = new Set(
    Object.values(contents).map((fileName) => fileName.toLowerCase())
  )
  return alternates.flatMap(({ glyphId, name, layerByMasterId }) => {
    const layer = layerByMasterId.get(masterId)
    if (!layer) return []
    const fileName = userNameToFileName(name, usedFileNames, '.glif')
    usedFileNames.add(fileName.toLowerCase())
    return [{ glyphId, layerId: layer.id, glyphName: name, fileName }]
  })
}

const mergeDesignspaceRules = (
  existingRules: DesignspaceRule[],
  generatedRules: DesignspaceRule[],
  bracketLayers: KumikoGlyphSpecialLayerMetadata[]
) => {
  const replacedNames = new Set([
    ...generatedRules.map((rule) => rule.name),
    ...bracketLayers.map(({ glyphId, layerId }) => `${glyphId}.${layerId}`),
  ])
  return [
    ...existingRules.filter((rule) => !replacedNames.has(rule.name)),
    ...generatedRules,
  ]
}

// One UFO for each location, as two sources may not share one.
const makeBraceUfoSourceEntries = (
  project: KumikoProjectRecord,
  braceLayers: KumikoGlyphSpecialLayerMetadata[],
  axes: FontAxis[],
  usedLocationKeys: ReadonlySet<string>,
  usedNames: Set<string>
): KumikoUfoExportSourceEntry[] => {
  const byLocation = new Map<
    string,
    Map<string, KumikoGlyphSpecialLayerMetadata>
  >()
  for (const layer of braceLayers) {
    const key = locationKey(layer.braceLocation ?? {}, axes)
    if (usedLocationKeys.has(key)) continue
    const layers = byLocation.get(key) ?? new Map()
    byLocation.set(key, layers)
    if (!layers.has(layer.glyphId)) {
      layers.set(layer.glyphId, layer)
    }
  }
  return [...byLocation].map(([key, layersByGlyphId]) => {
    const [first] = layersByGlyphId.values()
    const location = first!.braceLocation ?? {}
    const isShared = layersByGlyphId.size > 1
    const locationName = axes
      .map(
        ({ name, defaultValue }) => `${name}${location[name] ?? defaultValue}`
      )
      .join('-')
    const filename = makeUniqueUfoDir(
      isShared ? locationName : `${first!.glyphId}-${first!.layerId}`,
      usedNames,
      '.brace.ufo'
    )
    const name = isShared ? locationName : first!.name || first!.layerId
    return {
      source: {
        ufoId: isShared
          ? `brace:${key}`
          : makeBraceUfoId(first!.glyphId, first!.layerId),
        relativePath: joinRelativePath(
          dirname(project.sourceData?.ufo?.designspacePath ?? ''),
          filename
        ),
        defaultLayerId: first!.layerId,
        layers: [
          {
            layerId: DEFAULT_UFO_LAYER_ID,
            glyphDir: DEFAULT_UFO_GLYPH_DIR,
          },
        ],
        contents: {},
        glyphOrder: [...layersByGlyphId.keys()],
        metainfo: null,
        fontinfoExtra: null,
        libExtra: null,
        groupsExtra: null,
        kerningExtra: null,
      },
      designspaceSource: { filename, name, styleName: name, location },
      layerIds: Object.fromEntries(
        [...layersByGlyphId].map(([glyphId, { layerId }]) => [glyphId, layerId])
      ),
    }
  })
}

export const buildMetadata = (
  project: KumikoProjectRecord,
  activeUfoId: string,
  contents: Record<string, string>,
  glyphMetadata: KumikoGlyphMetadataRecord[],
  sourceOverride?: KumikoProjectUfoSource
): UfoMetadataRecord => {
  const { source } = getUfoSource(project, activeUfoId, sourceOverride)
  const metadataFontData = makeProjectFontDataFromMetadata(
    project,
    glyphMetadata
  )
  // Canonical project kerning wins; imported non-kerning groups survive.
  // Each UFO gets its own master's pairs — writing the default master's
  // kerning into every UFO would clobber the other masters' data.
  const ufoKerning = serializeUfoKerning(
    {
      kerningGroups: metadataFontData.kerningGroups,
      kerningPairs: resolveUfoKerningPairs(project, source.ufoId),
      verticalKerningPairs: resolveUfoVerticalKerningPairs(
        project,
        source.ufoId
      ),
    },
    {
      groups: source.groupsExtra,
    }
  )
  return {
    projectId: project.projectId,
    ufoId: source.ufoId,
    relativePath: source.relativePath,
    metainfo: source.metainfo ?? {},
    fontinfo: buildMergedUfoFontInfo(
      project,
      source,
      project.title || project.projectId
    ),
    lib: buildUfoLibFromFontData(metadataFontData, source.libExtra, {
      // Each UFO's lib carries its own master's vertical kerning, with group
      // references mapped to this UFO's group keys.
      verticalKerning: ufoKerning.verticalKerning,
    }),
    groups: ufoKerning.groups,
    kerning: ufoKerning.kerning,
    featuresText: selectUfoFeatureText(metadataFontData),
    layers: source.layers,
    contents,
    glyphOrder:
      source.glyphOrder.length > 0 ? source.glyphOrder : project.glyphOrder,
    textStyle: source.textStyle ?? null,
    updatedAt: project.updatedAt,
  }
}

const orderGlyphExportMetadata = <
  T extends Pick<KumikoGlyphRecord, 'glyphId' | 'sourceData'>,
>(
  project: KumikoProjectRecord,
  glyphs: T[]
): T[] => {
  const byGlyphId = new Map(glyphs.map((glyph) => [glyph.glyphId, glyph]))
  const orderedGlyphIds = new Set(project.glyphOrder)
  return [
    ...project.glyphOrder
      .map((glyphId) => byGlyphId.get(glyphId))
      .filter((glyph): glyph is T => Boolean(glyph)),
    ...glyphs.filter((glyph) => !orderedGlyphIds.has(glyph.glyphId)),
  ]
}

const listImportedSources = (
  project: KumikoProjectRecord
): DesignspaceSourceOut[] => {
  const masters = listDesignspaceMasters(project)
  if (masters.length === 0) return []
  // A source whose file or layer is missing is written back as it was.
  return project.sourceData!.ufo!.designspace!.sources.flatMap((source) => {
    const match = masters.find((item) => item.source === source)
    return match && match.ufo.isAddedMaster && !match.master
      ? []
      : [{ ...source, location: match?.master?.location ?? source.location }]
  })
}

export const buildKumikoUfoExportManifest = async (
  projectId: string,
  loadedProject?: KumikoProjectRecord
): Promise<KumikoUfoExportManifest> => {
  const project = loadedProject ?? (await loadKumikoProjectRecord(projectId))
  if (!project) {
    throw new Error('找不到 Kumiko 專案')
  }
  const importedSources = listImportedSources(project)
  const listedUfoIds = new Set(
    listDesignspaceMasters(project).map(({ ufo }) => ufo.ufoId)
  )
  const baseUfoSourceEntries: KumikoUfoExportSourceEntry[] = project.sourceData
    ?.ufo?.ufos?.length
    ? listProjectUfoSources(project).map((source, index) => ({
        source,
        designspaceSource: !listedUfoIds.has(source.ufoId)
          ? getProjectDesignspaceSource(project, source, index)
          : undefined,
      }))
    : getGenericExportSources(project)

  const glyphScan = await listKumikoGlyphExportScanForProject(projectId)
  const glyphs = orderGlyphExportMetadata(project, glyphScan.metadata)
  const glyphIds = glyphs.map((glyph) => glyph.glyphId)
  const glyphIdSet = new Set(glyphIds)
  const specialLayers = glyphScan.specialLayers.filter((layer) =>
    glyphIdSet.has(layer.glyphId)
  )
  const braceLayers = specialLayers.filter(
    (layer) => layer.type === 'brace' && layer.braceLocation
  )
  const bracketLayers = specialLayers.filter(
    (layer) => layer.type === 'bracket' && layer.bracketAxisRules
  )
  const bracketGlyphs = (
    await loadKumikoGlyphRecords(
      [...new Set(bracketLayers.map(({ glyphId }) => glyphId))].map((glyphId) =>
        makeKumikoGlyphKey(projectId, glyphId)
      )
    )
  ).map(kumikoGlyphRecordToGlyphData)
  const masterIds = baseUfoSourceEntries
    .filter(({ source }) => !isBraceUfo(source))
    .map(({ source }) => getCanonicalLayerIdForUfo(project, source))
  const brackets = bracketGlyphs.map((glyph) =>
    listBracketAlternates(glyph, masterIds)
  )
  const bracketAlternates = brackets.flatMap(({ alternates }) => alternates)
  const axes = project.axes?.axes ?? []
  const usedNames = new Set(
    baseUfoSourceEntries.map(({ source }) =>
      basename(source.relativePath).toLowerCase()
    )
  )
  const braceUfoSourceEntries = makeBraceUfoSourceEntries(
    project,
    braceLayers,
    axes,
    new Set(
      [
        ...Object.values(project.sources ?? {}),
        ...importedSources,
        ...baseUfoSourceEntries.flatMap(
          ({ designspaceSource }) => designspaceSource ?? []
        ),
      ].map(({ location }) => locationKey(location, axes))
    ),
    usedNames
  )
  const glyphsById = new Map(glyphs.map((glyph) => [glyph.glyphId, glyph]))
  const ufoSourceEntries = [...baseUfoSourceEntries, ...braceUfoSourceEntries]
  const ufos = ufoSourceEntries.map((entry) => {
    const { source, designspaceSource, layerIds } = entry
    const { defaultLayer, canonicalLayerId } = getUfoSource(
      project,
      source.ufoId,
      source
    )
    // One that is not drawn in this master has no file there.
    const isSparse =
      isBraceUfo(source) || Boolean(findAddedMaster(project, source.ufoId))
    const entryGlyphIds = isSparse
      ? glyphIds.filter((glyphId) =>
          layerIds
            ? layerIds[glyphId]
            : glyphScan.presence.get(glyphId)?.layers[canonicalLayerId]
        )
      : glyphIds
    const entryGlyphs = entryGlyphIds
      .map((glyphId) => glyphsById.get(glyphId))
      .filter((glyph): glyph is KumikoGlyphMetadataRecord => Boolean(glyph))
    const contents = makeContents(project, entryGlyphs, source.ufoId, source)
    const extraGlyphs = makeBracketExtraGlyphs(
      bracketAlternates,
      canonicalLayerId,
      contents
    )
    const metadataContents = {
      ...contents,
      ...Object.fromEntries(
        extraGlyphs.map((glyph) => [glyph.glyphName, glyph.fileName])
      ),
    }
    const metadata = buildMetadata(
      project,
      source.ufoId,
      metadataContents,
      entryGlyphs,
      source
    )
    const backgroundGlyphIds = new Set(
      entryGlyphIds.filter((glyphId) => {
        const presence = glyphScan.presence.get(glyphId)
        return presence
          ? Boolean(
              selectLayerForUfo(presence, canonicalLayerId)?.hasBackground
            )
          : false
      })
    )
    return {
      source,
      metadata,
      defaultLayer,
      contents,
      contentsByDir: Object.fromEntries(
        source.layers.map(({ glyphDir }) => [
          glyphDir,
          glyphDir === defaultLayer.glyphDir
            ? contents
            : makeBackgroundContents(
                source,
                glyphDir,
                contents,
                backgroundGlyphIds
              ),
        ])
      ),
      glyphIds: entryGlyphIds,
      backgroundGlyphIds,
      canonicalLayerId,
      layerIds,
      ...(extraGlyphs.length > 0 ? { extraGlyphs } : {}),
      designspaceSource,
    }
  })
  const hasMisplacedOutlines =
    importedSources.length > 0 &&
    [...glyphScan.presence.values()].some(({ layers }) =>
      baseUfoSourceEntries.some(
        ({ source: { defaultLayerId } }) =>
          !project.sources?.[defaultLayerId] && layers[defaultLayerId]?.ufoId
      )
    )
  const designspaceSources = [
    ...importedSources,
    ...ufos.flatMap((ufo) => ufo.designspaceSource ?? []),
  ]
  const needsDesignspace =
    project.sourceFormat === 'designspace' ||
    Boolean(project.sourceData?.ufo?.designspacePath) ||
    designspaceSources.length > 1 ||
    braceUfoSourceEntries.length > 0 ||
    bracketLayers.length > 0
  const designspaceRules = mergeDesignspaceRules(
    project.sourceData?.ufo?.designspace?.rules ?? [],
    brackets.flatMap(({ rules }) => rules),
    bracketLayers
  )
  const designspace =
    needsDesignspace && designspaceSources.length > 0
      ? {
          relativePath:
            resolveDesignspacePath(project) ??
            `${project.title || project.projectId}.designspace`,
          text: serializeDesignspace(
            project.axes,
            designspaceSources,
            designspaceRules,
            project.exportInstances ?? []
          ),
        }
      : null
  return {
    project,
    ufos,
    hasMisplacedOutlines,
    totalGlyphs: ufos.reduce(
      (sum, ufo) => sum + ufo.glyphIds.length + (ufo.extraGlyphs?.length ?? 0),
      0
    ),
    designspace,
  }
}

export const loadKumikoUfoExportGlyphBatch = async (input: {
  project: KumikoProjectRecord
  activeUfoId: string
  source?: KumikoProjectUfoSource
  contents: Record<string, string>
  glyphIds: string[]
  layerIds?: Record<string, string>
  targetLayer?: UfoLayerRecord
}): Promise<UfoGlyphRecord[]> => {
  const glyphs = await loadKumikoGlyphRecords(
    input.glyphIds.map((glyphId) =>
      makeKumikoGlyphKey(input.project.projectId, glyphId)
    )
  )
  const { defaultLayer, canonicalLayerId } = getUfoSource(
    input.project,
    input.activeUfoId,
    input.source
  )
  const targetLayer = input.targetLayer ?? defaultLayer
  return glyphs.flatMap((glyph) => {
    const layerId = input.layerIds?.[glyph.glyphId]
    const layer = selectLayerForUfo(glyph, layerId ?? canonicalLayerId)
    if (
      targetLayer.layerId !== defaultLayer.layerId &&
      (!isUfoBackgroundLayer(targetLayer, defaultLayer) || !layer?.background)
    ) {
      return []
    }
    return [
      toUfoGlyphRecord({
        project: input.project,
        glyph,
        activeUfoId: input.activeUfoId,
        source: input.source,
        fileName: input.contents[glyph.glyphId] ?? `${glyph.glyphId}.glif`,
        targetLayer,
        layerId,
      }),
    ]
  })
}

export const loadKumikoUfoExportExtraGlyphBatch = async (input: {
  project: KumikoProjectRecord
  activeUfoId: string
  source?: KumikoProjectUfoSource
  extraGlyphs: KumikoUfoExportExtraGlyph[]
  targetLayer?: UfoLayerRecord
}): Promise<UfoGlyphRecord[]> => {
  const uniqueGlyphIds = [
    ...new Set(input.extraGlyphs.map((glyph) => glyph.glyphId)),
  ]
  const glyphs = await loadKumikoGlyphRecords(
    uniqueGlyphIds.map((glyphId) =>
      makeKumikoGlyphKey(input.project.projectId, glyphId)
    )
  )
  const glyphsById = new Map(glyphs.map((glyph) => [glyph.glyphId, glyph]))
  return input.extraGlyphs.flatMap((extraGlyph) => {
    const glyph = glyphsById.get(extraGlyph.glyphId)
    if (!glyph) {
      return []
    }
    return [
      toUfoGlyphRecord({
        project: input.project,
        glyph,
        activeUfoId: input.activeUfoId,
        source: input.source,
        fileName: extraGlyph.fileName,
        targetLayer: input.targetLayer,
        layerId: extraGlyph.layerId,
        glyphName: extraGlyph.glyphName,
      }),
    ]
  })
}

export const buildKumikoUfoExportState = async (
  projectId: string
): Promise<{ project: KumikoProjectRecord; ufos: KumikoUfoExportUfo[] }> => {
  const manifest = await buildKumikoUfoExportManifest(projectId)
  const ufos = await Promise.all(
    manifest.ufos.map(async (ufo) => {
      const defaultGlyphs = await loadKumikoUfoExportGlyphBatch({
        project: manifest.project,
        activeUfoId: ufo.metadata.ufoId,
        source: ufo.source,
        contents: ufo.contents,
        glyphIds: ufo.glyphIds,
        layerIds: ufo.layerIds,
      })
      const extraGlyphs = await loadKumikoUfoExportExtraGlyphBatch({
        project: manifest.project,
        activeUfoId: ufo.metadata.ufoId,
        source: ufo.source,
        extraGlyphs: ufo.extraGlyphs ?? [],
        targetLayer: ufo.defaultLayer,
      })
      return {
        metadata: ufo.metadata,
        layers: ufo.metadata.layers.map((layer) => ({
          layer,
          glyphs:
            layer.layerId === ufo.defaultLayer.layerId
              ? [...defaultGlyphs, ...extraGlyphs]
              : [],
        })),
      } satisfies KumikoUfoExportUfo
    })
  )
  return {
    project: manifest.project,
    ufos,
  }
}
