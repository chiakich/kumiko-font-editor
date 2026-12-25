import {
  serializeDesignspace,
  type DesignspaceRule,
  type DesignspaceSourceOut,
} from '@/lib/fontFormats/designspace'
import {
  defaultSubstituteName,
  describeSubstitutions,
  isIncompleteBracketLayer,
  listBracketAlternates,
  readSubstituteName,
  type BracketAlternate,
} from '@/lib/fontFormats/bracketAlternates'
import { findSubstitutes } from '@/lib/fontFormats/designspaceSubstitutes'
import { readProjectDesignspace } from '@/lib/fontFormats/designspaceAxisNames'
import { buildUfoLibFromFontData } from '@/lib/fontFormats/fontInfoSettings'
import {
  filterSkipped,
  findSkippedGlyphs,
  putSkippedGlyphs,
  putSkippedInDesignspace,
  type SkippedGlyphs,
} from '@/lib/fontFormats/skippedGlyphs'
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
  KumikoGlyphLayerPresence,
  KumikoGlyphSpecialLayerMetadata,
  KumikoProjectRecord,
} from '@/lib/project/kumikoProjectTypes'
import {
  DEFAULT_UFO_GLYPH_DIR,
  DEFAULT_UFO_LAYER_ID,
  buildMergedUfoFontInfo,
  findAddedMaster,
  findLayerOfUfo,
  getDefaultUfoSource,
  getCanonicalLayerIdForUfo,
  getGenericExportSources,
  getProjectDesignspaceSource,
  getUfoSource,
  isBraceUfo,
  listDesignspaceMasters,
  listMastersWithoutUfo,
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
import {
  findSourceIdAtLocation,
  getDefaultLocation,
  getGlyphMasterLayerForSource,
  getOrderedGlyphLayers,
  locationKey,
} from '@/font/designspaceLocation'
import type { FontAxis, GlyphData, GlyphLayerData } from '@/domain'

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
  // Not drawn in this master, though the UFO may still have a file of them:
  // Kumiko used to put the outline of another master there.
  undrawnGlyphIds: ReadonlySet<string>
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
  substitutes: KumikoUfoExportSubstitutes
  skipped: SkippedGlyphs
}

export interface KumikoUfoExportSubstitutes {
  // The glyph that each substitute of a rule belongs to, now or before.
  ownerByName: Map<string, string>
  usedNames: Set<string>
  // Glyphs whose rules differ from the ones the project was read with.
  changedGlyphIds: Set<string>
}

// For a send: every other glyph keeps the rules and files it has.
export interface KumikoUfoExportScope {
  editedGlyphIds: ReadonlySet<string>
  heldBackGlyphIds: ReadonlySet<string>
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
  contents: Record<string, string>,
  knownContents: Record<string, string>
): KumikoUfoExportExtraGlyph[] => {
  const usedFileNames = new Set(
    [...Object.values(contents), ...Object.values(knownContents)].map(
      (fileName) => fileName.toLowerCase()
    )
  )
  return alternates.flatMap(({ glyphId, name, layerByMasterId }) => {
    const layer = layerByMasterId.get(masterId)
    if (!layer || contents[name]) return []
    const fileName =
      knownContents[name] ?? userNameToFileName(name, usedFileNames, '.glif')
    usedFileNames.add(fileName.toLowerCase())
    return [{ glyphId, layerId: layer.id, glyphName: name, fileName }]
  })
}

const listBrackets = (input: {
  project: KumikoProjectRecord
  glyphs: GlyphData[]
  glyphIds: ReadonlySet<string>
  ufos: KumikoProjectUfoSource[]
  scope?: KumikoUfoExportScope
}) => {
  const { project, glyphIds, ufos, scope } = input
  const axes = project.axes?.axes ?? []
  const rules = readProjectDesignspace(project)?.rules ?? []
  const isGlyph = (name: string) => glyphIds.has(name)
  const known = findSubstitutes(rules, isGlyph)
  const nameByFile = new Map(
    ufos.flatMap(({ ufoId, contents }) =>
      Object.entries(contents).map(([name, file]) => [`${ufoId}/${file}`, name])
    )
  )
  // Layers read by older versions only tell the file they came from, which may
  // have got the name of the layer since.
  const getSubstituteNameOf = (glyphId: string) => (layer: GlyphLayerData) => {
    const ufo = layer.sourceData?.ufo as
      | { ufoId?: string; fileName?: string }
      | undefined
    const name =
      readSubstituteName(layer) ??
      nameByFile.get(`${ufo?.ufoId}/${ufo?.fileName}`)
    if (name && !isGlyph(name)) return name
    const own = defaultSubstituteName(glyphId, layer.id)
    return (
      readSubstituteName(layer) ?? (known.isSubstitute(own) ? own : undefined)
    )
  }
  const masters = ufos
    .filter((source) => !isBraceUfo(source))
    .map((source) => ({
      id: getCanonicalLayerIdForUfo(project, source),
      isAdded: Boolean(findAddedMaster(project, source.ufoId)),
    }))
  const masterIds = masters.map(({ id }) => id)
  const rulesOf = (glyphId: string) =>
    rules.flatMap((rule) => {
      const substitutions = rule.substitutions.filter(({ name }) =>
        known.ownersOf(name).includes(glyphId)
      )
      return substitutions.length > 0 ? [{ ...rule, substitutions }] : []
    })

  const alternates: BracketAlternate[] = []
  const rulesByGlyphId = new Map<string, DesignspaceRule[]>()
  const changedGlyphIds = new Set<string>()
  const setRules = (glyphId: string, next: DesignspaceRule[]) => {
    if (
      describeSubstitutions(rulesOf(glyphId), axes) !==
      describeSubstitutions(next, axes)
    ) {
      rulesByGlyphId.set(glyphId, next)
      changedGlyphIds.add(glyphId)
    }
  }
  const usedAlternates = new Map<string, BracketAlternate>()
  const replacedNames = new Set(
    rules.flatMap(({ substitutions }) => substitutions.map(({ name }) => name))
  )
  const isListed = (name: string) => ufos.some(({ contents }) => contents[name])
  const isEditedGlyph = ({ id }: GlyphData) =>
    !scope || scope.editedGlyphIds.has(id)
  // The others keep their names, so they come first.
  const orderedGlyphs = [...input.glyphs].sort(
    (a, b) => Number(isEditedGlyph(a)) - Number(isEditedGlyph(b))
  )
  for (const glyph of orderedGlyphs) {
    const getSubstituteName = getSubstituteNameOf(glyph.id)
    const layers = getOrderedGlyphLayers(glyph).filter(
      ({ type }) => type === 'bracket'
    )
    const isIncomplete = layers.some(isIncompleteBracketLayer)
    const isEdited = isEditedGlyph(glyph)
    const ownRules = rulesOf(glyph.id)
    const names = new Set(
      ownRules.flatMap(({ substitutions }) =>
        substitutions.map((item) => item.with)
      )
    )
    // Nothing unknown is left where an older version removed the files.
    const isPartlyKnown = isIncomplete && [...names].some(isListed)
    if (isEdited && !(scope && isPartlyKnown)) {
      const made = listBracketAlternates(glyph, masterIds, {
        axes,
        isGlyph,
        usedAlternates,
        getSubstituteName,
      })
      alternates.push(...made.alternates)
      setRules(glyph.id, made.rules)
      continue
    }
    const layerNames = new Set(layers.map(getSubstituteName))
    for (const name of names) {
      if (usedAlternates.has(name)) continue
      const alternate = {
        glyphId: glyph.id,
        name,
        isReplaced: replacedNames.has(name),
        layerByMasterId: new Map(
          masters.map(({ id, isAdded }) => [
            id,
            layers.findLast(
              (layer) =>
                layer.associatedMasterId === id &&
                getSubstituteName(layer) === name
            ) ??
              (isAdded && !isIncomplete
                ? (getGlyphMasterLayerForSource(glyph, id) ?? undefined)
                : undefined),
          ])
        ),
      }
      alternates.push(alternate)
      usedAlternates.set(name, alternate)
    }
    if (isEdited) {
      const isLeft = (name: string) =>
        !known.isSubstitute(name) || layerNames.has(name)
      setRules(
        glyph.id,
        ownRules.map((rule) => ({
          ...rule,
          substitutions: rule.substitutions.filter(
            (item) => isLeft(item.name) && isLeft(item.with)
          ),
        }))
      )
    }
  }
  // Glyphs without a bracket layer any more, or gone altogether.
  const withLayers = new Set(input.glyphs.map(({ id }) => id))
  const isGone = (glyphId: string) =>
    !scope ||
    (isGlyph(glyphId)
      ? scope.editedGlyphIds.has(glyphId)
      : !scope.heldBackGlyphIds.has(glyphId) &&
        ufos.some(({ contents }) => glyphId in contents))
  for (const { substitutions } of rules) {
    for (const { name, with: target } of substitutions) {
      for (const owner of known.ownersOf(name)) {
        if (!withLayers.has(owner) && !isGlyph(target) && isGone(owner)) {
          setRules(owner, [])
        }
      }
    }
  }

  const nextRules = [
    ...rules.flatMap((rule) => {
      const substitutions = rule.substitutions.filter(({ name }) => {
        const owners = known.ownersOf(name)
        return (
          owners.length === 0 ||
          owners.some((owner) => !rulesByGlyphId.has(owner))
        )
      })
      return substitutions.length > 0 || rule.substitutions.length === 0
        ? [{ ...rule, substitutions }]
        : []
    }),
    ...[...rulesByGlyphId.values()]
      .flat()
      .filter(({ substitutions }) => substitutions.length > 0),
  ]
  const next = findSubstitutes(nextRules, isGlyph)
  return {
    alternates,
    rules: nextRules,
    substitutes: {
      ownerByName: new Map(
        [known, next].flatMap(({ names, ownerOf }) =>
          names.flatMap((name) => {
            const owner = ownerOf(name)
            return owner ? [[name, owner] as const] : []
          })
        )
      ),
      usedNames: new Set(next.names),
      changedGlyphIds,
    },
  }
}

// Brace layers that were not read from a UFO, by the UFO that already exists for
// their location.
const listLayersForBraceUfos = (
  project: KumikoProjectRecord,
  braceLayers: KumikoGlyphSpecialLayerMetadata[],
  axes: FontAxis[],
  presence: ReadonlyMap<string, KumikoGlyphLayerPresence>
) => {
  const ufos = listDesignspaceMasters(project)
    .filter(({ ufo }) => isBraceUfo(ufo))
    .map(({ location, ufo }) => ({
      ufoId: ufo.ufoId,
      key: locationKey(location, axes),
      canonicalLayerId: getCanonicalLayerIdForUfo(project, ufo),
    }))
  const layerIdsByUfoId = new Map<string, Record<string, string>>()
  for (const { glyphId, layerId, braceLocation } of braceLayers) {
    const key = locationKey(braceLocation ?? {}, axes)
    const here = ufos.filter((ufo) => ufo.key === key)
    const layers = presence.get(glyphId)?.layers ?? {}
    const home =
      here.find(({ ufoId }) => ufoId === layers[layerId]?.ufoId) ?? here[0]
    if (
      home &&
      !here.some(
        (ufo) =>
          layers[ufo.canonicalLayerId] ||
          layerIdsByUfoId.get(ufo.ufoId)?.[glyphId]
      )
    ) {
      layerIdsByUfoId.set(home.ufoId, {
        ...layerIdsByUfoId.get(home.ufoId),
        [glyphId]: layerId,
      })
    }
  }
  return layerIdsByUfoId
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
  const defaults = getDefaultLocation(axes)
  return [...byLocation].map(([key, layersByGlyphId]) => {
    const [first] = layersByGlyphId.values()
    const location = first!.braceLocation ?? {}
    const isShared = layersByGlyphId.size > 1
    const locationName = axes
      .map(({ name }) => `${name}${location[name] ?? defaults[name]}`)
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

const isSparseUfo = (
  project: KumikoProjectRecord,
  source: KumikoProjectUfoSource
) => isBraceUfo(source) || Boolean(findAddedMaster(project, source.ufoId))

// A UFO has a file for each glyph that is drawn in its master. Only the default
// master borrows an outline, as compilers drop what is missing there.
const listGlyphIdsByUfo = (input: {
  project: KumikoProjectRecord
  glyphIds: string[]
  presence: ReadonlyMap<string, KumikoGlyphLayerPresence>
  entries: KumikoUfoExportSourceEntry[]
  newBraceEntries: KumikoUfoExportSourceEntry[]
}) => {
  const { project, glyphIds, presence, entries } = input
  const claimed = new Set<string>()
  const drawnByUfoId = new Map(
    entries.map((entry) => {
      const { source, layerIds } = entry
      const ids = {
        canonicalLayerId: getCanonicalLayerIdForUfo(project, source),
        ufoId: source.ufoId,
      }
      const isNewBraceUfo = input.newBraceEntries.includes(entry)
      const drawn = new Set(
        glyphIds.filter(
          (glyphId) =>
            layerIds?.[glyphId] ??
            (!isNewBraceUfo &&
              findLayerOfUfo(presence.get(glyphId)?.layers ?? {}, ids))
        )
      )
      drawn.forEach((glyphId) => claimed.add(glyphId))
      return [source.ufoId, drawn] as const
    })
  )
  // The first master of a font that began without sources can have its outlines
  // in a layer that no source names.
  const isUfoProject = Boolean(project.sourceData?.ufo?.ufos?.length)
  const masterIds = new Set(
    entries.flatMap(({ source }) => [
      getCanonicalLayerIdForUfo(project, source),
      source.ufoId,
    ])
  )
  const hasUnnamedMaster = (glyphId: string) =>
    Object.entries(presence.get(glyphId)?.layers ?? {}).some(
      ([id, { type, associatedMasterId }]) =>
        (type ?? 'master') === 'master' &&
        !masterIds.has(id) &&
        !masterIds.has(associatedMasterId ?? id)
    )
  const unnamed = isUfoProject
    ? undefined
    : [...drawnByUfoId.values()].find((drawn) => drawn.size === 0)
  if (unnamed) {
    glyphIds.filter(hasUnnamedMaster).forEach((glyphId) => {
      unnamed.add(glyphId)
      claimed.add(glyphId)
    })
  }
  const sources = entries.map(({ source }) => source)
  const defaultId = isUfoProject ? null : findSourceIdAtLocation(project, {})
  const home =
    sources.find(({ defaultLayerId }) => defaultLayerId === defaultId) ??
    getDefaultUfoSource(project, sources)
  const canBorrow = home && !isSparseUfo(project, home)
  // A font that came without the glyph there is left that way.
  const isLeftOut = (glyphId: string) =>
    !home?.contents[glyphId] &&
    sources.some(({ contents }) => contents[glyphId])
  glyphIds
    .filter(
      (glyphId) =>
        // One whose layers belong to no master would be in no file at all.
        !claimed.has(glyphId) || (canBorrow && !isLeftOut(glyphId))
    )
    .forEach((glyphId) => home && drawnByUfoId.get(home.ufoId)?.add(glyphId))
  return new Map(
    [...drawnByUfoId].map(([ufoId, drawn]) => [
      ufoId,
      {
        drawn: glyphIds.filter((glyphId) => drawn.has(glyphId)),
        undrawn: new Set(glyphIds.filter((glyphId) => !drawn.has(glyphId))),
      },
    ])
  )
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
      mastersWithoutUfo: listMastersWithoutUfo(project).map(({ id }) => id),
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
    // Some fonts list a glyph twice.
    ...[...orderedGlyphIds]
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
  const named = readProjectDesignspace(project)!.sources
  // A source whose file or layer is missing is written back as it was.
  return project.sourceData!.ufo!.designspace!.sources.flatMap((source, at) => {
    const match = masters.find((item) => item.source === source)
    return match && match.ufo.isAddedMaster && !match.master
      ? []
      : [
          {
            ...source,
            location: match?.master?.location ?? named[at].location,
          },
        ]
  })
}

export const buildKumikoUfoExportManifest = async (
  projectId: string,
  loadedProject?: KumikoProjectRecord,
  scope?: KumikoUfoExportScope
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
  const brackets = listBrackets({
    project,
    glyphs: bracketGlyphs,
    glyphIds: glyphIdSet,
    ufos: baseUfoSourceEntries.map(({ source }) => source),
    scope,
  })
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
  const layerIdsByUfoId = listLayersForBraceUfos(
    project,
    braceLayers,
    axes,
    glyphScan.presence
  )
  const ufoSourceEntries = [
    ...baseUfoSourceEntries.map((entry) => ({
      ...entry,
      layerIds: layerIdsByUfoId.get(entry.source.ufoId),
    })),
    ...braceUfoSourceEntries,
  ]
  const skipped = findSkippedGlyphs({
    ufo: project.sourceData?.ufo,
    glyphs,
    ownerByName: new Map(
      [...brackets.substitutes.ownerByName].filter(([name]) =>
        brackets.substitutes.usedNames.has(name)
      )
    ),
  })
  const glyphIdsByUfoId = listGlyphIdsByUfo({
    project,
    glyphIds,
    presence: glyphScan.presence,
    entries: ufoSourceEntries,
    newBraceEntries: braceUfoSourceEntries,
  })
  const ufos = ufoSourceEntries.map((entry) => {
    const { source, designspaceSource, layerIds } = entry
    const { defaultLayer, canonicalLayerId } = getUfoSource(
      project,
      source.ufoId,
      source
    )
    const { drawn, undrawn } = glyphIdsByUfoId.get(source.ufoId)!
    const isSparse = isSparseUfo(project, source)
    const entryGlyphIds = drawn
    const entryGlyphs = entryGlyphIds
      .map((glyphId) => glyphsById.get(glyphId))
      .filter((glyph): glyph is KumikoGlyphMetadataRecord => Boolean(glyph))
    const contents = makeContents(project, entryGlyphs, source.ufoId, source)
    const extraGlyphs = makeBracketExtraGlyphs(
      brackets.alternates,
      canonicalLayerId,
      contents,
      source.contents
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
      // The others keep the names and the order that this lib has for them.
      isSparse ? entryGlyphs : glyphs,
      source
    )
    metadata.lib =
      putSkippedGlyphs(metadata.lib, skipped, !source.libExtra) ?? null
    const backgroundGlyphIds = new Set(
      entryGlyphIds.filter((glyphId) => {
        const presence = glyphScan.presence.get(glyphId)
        const layerId = layerIds?.[glyphId]
        const layer =
          presence &&
          (layerId
            ? presence.layers[layerId]
            : selectLayerForUfo(presence, {
                canonicalLayerId,
                ufoId: source.ufoId,
              }))
        return Boolean(layer?.hasBackground)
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
      undrawnGlyphIds: isSparse ? new Set<string>() : undrawn,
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
  const designspace =
    needsDesignspace && designspaceSources.length > 0
      ? {
          relativePath:
            resolveDesignspacePath(project) ??
            `${project.title || project.projectId}.designspace`,
          text: serializeDesignspace(
            project.axes,
            designspaceSources,
            brackets.rules,
            project.exportInstances ?? [],
            undefined,
            putSkippedInDesignspace(
              project.sourceData?.ufo,
              filterSkipped(
                skipped,
                (name) =>
                  !scope?.heldBackGlyphIds.has(
                    brackets.substitutes.ownerByName.get(name) ?? name
                  )
              )
            )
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
    substitutes: brackets.substitutes,
    skipped,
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
    const layer = layerId
      ? glyph.layers[layerId]
      : selectLayerForUfo(glyph, {
          canonicalLayerId,
          ufoId: input.activeUfoId,
        })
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
