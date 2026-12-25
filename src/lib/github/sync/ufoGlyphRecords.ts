import { hashString } from '@/lib/hash'
import {
  GLYPH_COMMENTS_KEY,
  listCommentsOfLayer,
  putStoredComments,
  replaceCommentsOfLayer,
  takeStoredComments,
} from '@/lib/glyph/glyphComments'
import { withUfoVerticalOrigin } from '@/lib/fontFormats/verticalMetrics'
import {
  putOwnGlyphFields,
  readPulledGlyphFields,
} from '@/lib/fontFormats/ufoOwnGlyphFields'
import { withStrokes } from '@/lib/strokes/strokeRecords'
import type {
  KumikoGlyphLayerRecord,
  KumikoGlyphRecord,
  KumikoProjectRecord,
} from '@/lib/project/kumikoProjectTypes'
import {
  buildBoundsResolver,
  glyphRecordToLayerContent,
  isUfoBackgroundLayer,
  pathToUfoContour,
} from '@/lib/fontFormats/ufoFormat'
import { toUfoGuideline } from '@/lib/fontFormats/ufoGuidelines'
import type { UfoGlyphRecord, UfoLayerRecord } from '@/lib/fontFormats/ufoTypes'
import { parseUfoColor, serializeUfoColor } from '@/lib/color/kumikoColor'
import {
  getKumikoComponentRefMatrix,
  kumikoGlyphRecordToGlyphData,
} from '@/lib/project/kumikoFontDataAdapter'
import {
  findSourceIdAtLocation,
  getOrderedGlyphLayers,
  locationKey,
} from '@/font/designspaceLocation'
import {
  isIncompleteBracketLayer,
  listBracketAlternates,
  readSubstituteName,
  sortRulesAsLayers,
  toAxisRules,
  toGlyphName,
} from '@/lib/fontFormats/bracketAlternates'
import type { DesignspaceRule } from '@/lib/fontFormats/designspace'
import {
  getBracketLayerId,
  uniqueLayerId,
} from '@/lib/fontFormats/ufoMultiMaster'
import type { FontAxis, GlyphData, GlyphLayerData } from '@/domain'
import {
  getCanonicalLayerIdForUfo,
  getUfoSource,
  isBraceUfo,
  listDesignspaceMasters,
  listProjectUfoSources,
  resolvePulledLayerId,
  readGlyphUfoSource,
  readLayerUfoSource,
  selectLayerForUfo,
  type KumikoProjectUfoSource,
} from '@/lib/github/sync/ufoExportSources'

type KumikoUfoLayerContent = Pick<
  KumikoGlyphLayerRecord,
  'paths' | 'componentRefs' | 'anchors' | 'guidelines' | 'metrics'
>

export const toUfoGlyphRecord = (input: {
  project: KumikoProjectRecord
  glyph: KumikoGlyphRecord
  activeUfoId: string
  fileName: string
  source?: KumikoProjectUfoSource
  layerId?: string
  glyphName?: string
  targetLayer?: UfoLayerRecord
}): UfoGlyphRecord => {
  const { source, defaultLayer } = getUfoSource(
    input.project,
    input.activeUfoId,
    input.source
  )
  const targetLayer = input.targetLayer ?? defaultLayer
  const layer = input.layerId
    ? input.glyph.layers[input.layerId]
    : selectLayerForUfo(
        input.glyph,
        getCanonicalLayerIdForUfo(input.project, source)
      )
  if (!layer) {
    throw new Error(`字圖 ${input.glyph.glyphId} 沒有可寫入 UFO 的 layer`)
  }
  const isSyntheticBraceSource = source.ufoId.startsWith('brace:')
  const isPrimaryDefaultGlyph =
    targetLayer.layerId === defaultLayer.layerId &&
    !input.glyphName &&
    !input.layerId &&
    !isSyntheticBraceSource
  const content: KumikoUfoLayerContent | null =
    targetLayer.layerId === defaultLayer.layerId
      ? {
          paths: layer.paths,
          componentRefs: layer.componentRefs,
          anchors: layer.anchors,
          guidelines: layer.guidelines,
          metrics: layer.metrics,
        }
      : isUfoBackgroundLayer(targetLayer, defaultLayer)
        ? (layer.background ?? null)
        : null
  if (!content) {
    throw new Error(
      `字圖 ${input.glyph.glyphId} 沒有可寫入 UFO layer ${targetLayer.layerId} 的內容`
    )
  }
  const glyphSource = readGlyphUfoSource(input.glyph)
  const layerSource = readLayerUfoSource(layer)
  const isOwnFile =
    isPrimaryDefaultGlyph ||
    (layer.type !== 'master' &&
      layerSource.ufoId === source.ufoId &&
      targetLayer.layerId === defaultLayer.layerId)

  const lib = withStrokes(
    isOwnFile
      ? withUfoVerticalOrigin(
          isPrimaryDefaultGlyph && !isBraceUfo(source)
            ? putOwnGlyphFields(layerSource.lib ?? null, input.glyph)
            : (layerSource.lib ?? null),
          layer.verticalMetrics?.origin
        )
      : null,
    content.paths
  )

  return {
    projectId: input.project.projectId,
    ufoId: source.ufoId,
    layerId: targetLayer.layerId,
    glyphName: input.glyphName ?? input.glyph.glyphId,
    fileName: input.fileName,
    sourceHash: isPrimaryDefaultGlyph
      ? (glyphSource.sourceHash ?? layerSource.sourceHash ?? null)
      : null,
    remoteBlobSha: isPrimaryDefaultGlyph
      ? (glyphSource.remoteBlobSha ?? layerSource.remoteBlobSha ?? null)
      : null,
    unicodes: isPrimaryDefaultGlyph ? input.glyph.unicodes : [],
    advance: {
      width: content.metrics.width,
      height: isOwnFile ? (layer.verticalMetrics?.height ?? null) : null,
    },
    anchors: content.anchors.map((anchor) => ({
      x: anchor.x,
      y: anchor.y,
      name: anchor.name,
      color: serializeUfoColor(anchor.color),
      identifier: anchor.identifier ?? null,
    })),
    guidelines: content.guidelines.map(toUfoGuideline),
    contours: content.paths.map((path) => pathToUfoContour(path)),
    components: content.componentRefs.map((component) => {
      const matrix = getKumikoComponentRefMatrix(component)
      // Only the parts of the transform that differ from the format's defaults.
      // Writing xScale="1" on an unscaled component put an attribute in every
      // composed glyph that the source never had — and in a CJK font almost
      // every glyph is composed.
      return {
        base: component.glyphId,
        identifier: component.identifier ?? null,
        ...(matrix.a !== 1 ? { xScale: matrix.a } : {}),
        ...(matrix.b !== 0 ? { xyScale: matrix.b } : {}),
        ...(matrix.c !== 0 ? { yxScale: matrix.c } : {}),
        ...(matrix.d !== 1 ? { yScale: matrix.d } : {}),
        ...(matrix.e !== 0 ? { xOffset: matrix.e } : {}),
        ...(matrix.f !== 0 ? { yOffset: matrix.f } : {}),
      }
    }),
    note: isPrimaryDefaultGlyph
      ? (layerSource.note ?? input.glyph.note ?? null)
      : isOwnFile
        ? (layerSource.note ?? null)
        : null,
    image:
      isOwnFile && layer.image
        ? {
            ...layer.image,
            color: serializeUfoColor(layer.image.color),
          }
        : null,
    lib: isPrimaryDefaultGlyph
      ? putStoredComments(
          lib,
          listCommentsOfLayer(
            input.glyph,
            layer.id,
            findSourceIdAtLocation(input.project, {})
          ),
          layer.id
        )
      : lib,
    glifStyle: layerSource.glifStyle ?? null,
    dirty: input.glyph.syncDirty === 1,
    dirtyIndex: input.glyph.syncDirty,
    updatedAt: input.glyph.updatedAt,
  }
}

type UfoLayerContent = ReturnType<typeof glyphRecordToLayerContent>
type KumikoLayerContent = Omit<UfoLayerContent, 'components'>

const asPlainRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const omitLegacyLayerComponents = (content: UfoLayerContent) => {
  const layerContent = { ...content } as KumikoLayerContent & {
    components?: unknown
  }
  delete layerContent.components
  return layerContent
}

// Bracket layers with the substitute they are filed as.
const listNamedBracketLayers = (
  input: {
    project: KumikoProjectRecord
    glyph: GlyphData
    formerRules: DesignspaceRule[]
    axes: FontAxis[]
  },
  masters: { source: KumikoProjectUfoSource; id: string }[]
) => {
  const contentsByUfoId = new Map(
    masters.map(({ source }) => [source.ufoId, source.contents])
  )
  const filedNames = new Set(
    input.formerRules.flatMap(({ substitutions }) =>
      substitutions.map((item) => item.with)
    )
  )
  const { alternates } = listBracketAlternates(
    input.glyph,
    masters.map(({ id }) => id),
    { axes: input.axes }
  )
  return getOrderedGlyphLayers(input.glyph).flatMap((layer) => {
    if (layer.type !== 'bracket') return []
    const ufo = layer.sourceData?.ufo as
      | { ufoId?: string; fileName?: string }
      | undefined
    const contents = contentsByUfoId.get(ufo?.ufoId ?? '') ?? {}
    const name =
      readSubstituteName(layer) ??
      (ufo &&
        Object.keys(contents).find((key) => contents[key] === ufo.fileName)) ??
      alternates.find(
        (item) =>
          filedNames.has(item.name) &&
          item.layerByMasterId.get(layer.associatedMasterId ?? '') === layer
      )?.name
    return name ? [{ layer, name }] : []
  })
}

// Bracket layers as an import of the pulled files would give them. A file that
// did not change is not among those, so its layer stays.
export const rebuildBracketLayers = (input: {
  project: KumikoProjectRecord
  glyph: GlyphData
  isEdited: boolean
  formerRules: DesignspaceRule[]
  rules: DesignspaceRule[]
  axes: FontAxis[]
  // By UFO and glyph name, null where the file is gone.
  pulled: ReadonlyMap<string, { record: UfoGlyphRecord; text: string } | null>
}): GlyphData => {
  const { project, glyph, pulled } = input
  const defaultMasterId = findSourceIdAtLocation(project, {})
  const masters = listProjectUfoSources(project)
    .filter((source) => !isBraceUfo(source))
    .map((source) => ({
      source,
      id: getCanonicalLayerIdForUfo(project, source),
    }))
    .sort(
      (a, b) =>
        Number(b.id === defaultMasterId) - Number(a.id === defaultMasterId)
    )
  const former = listNamedBracketLayers(input, masters)
  const isIncomplete = former.some(({ layer }) =>
    isIncompleteBracketLayer(layer)
  )
  const layers = { ...glyph.layers }
  for (const { layer } of former) {
    delete layers[layer.id]
  }
  const layerOrder = getOrderedGlyphLayers(glyph)
    .map(({ id }) => id)
    .filter((id) => layers[id])
  const substitutions = sortRulesAsLayers(
    input.rules.flatMap((rule) =>
      rule.substitutions
        .filter(({ name }) => name === glyph.id)
        .map((substitution) => ({ rule, substitution }))
    ),
    ({ rule }) => toAxisRules(rule.conditions),
    input.axes
  )
  for (const { rule, substitution } of substitutions) {
    const name = substitution.with
    let isFirst = true
    for (const { id: masterId, source } of masters) {
      const index = former.findIndex(
        (item) =>
          item.name === name && item.layer.associatedMasterId === masterId
      )
      const file = pulled.get(`${source.ufoId}/${name}`)
      const [known] = index < 0 ? [] : former.splice(index, 1)
      if (file === null || (!file && !known)) continue
      const bracketId = getBracketLayerId(rule, substitution)
      const id = uniqueLayerId(
        layers,
        known?.layer.id ??
          (isFirst ? bracketId : toGlyphName(`${bracketId}.${masterId}`))
      )
      const { defaultLayer } = getUfoSource(project, source.ufoId, source)
      layers[id] = {
        ...known?.layer,
        ...(file && {
          // Of the former file, whose origin would hide the one of this.
          verticalMetrics: undefined,
          ...omitLegacyLayerComponents(
            glyphRecordToLayerContent(
              file.record,
              buildBoundsResolver([file.record])
            )
          ),
          sourceData: {
            ufo: {
              ufoId: source.ufoId,
              layerId: defaultLayer.layerId,
              glyphDir: defaultLayer.glyphDir,
              fileName: file.record.fileName,
              sourceHash: hashString(file.text),
              note: file.record.note,
              lib: file.record.lib,
              glifStyle: file.record.glifStyle ?? null,
              ...(isIncomplete ? {} : { glyphName: name }),
            },
          },
        }),
        id,
        name: known?.layer.name ?? id,
        type: 'bracket',
        associatedMasterId: masterId,
        bracketAxisRules: toAxisRules(rule.conditions),
      } as GlyphLayerData
      layerOrder.push(id)
      isFirst = false
    }
  }
  // Those that no rule names any more, unless there are edits to lose.
  for (const { layer, name } of input.isEdited ? former : []) {
    const master = masters.find(({ id }) => id === layer.associatedMasterId)
    if (pulled.get(`${master?.source.ufoId}/${name}`) !== null) {
      layers[layer.id] = layer
      layerOrder.push(layer.id)
    }
  }
  return { ...glyph, layers, layerOrder }
}

// One drawn in Kumiko has a layer id of its own.
const findOwnBraceLayerId = (
  project: KumikoProjectRecord,
  glyph: GlyphData | null,
  location: Record<string, number>
) => {
  const axes = project.axes?.axes ?? []
  const key = locationKey(location, axes)
  return Object.values(glyph?.layers ?? {}).find(
    ({ type, braceLocation }) =>
      type === 'brace' &&
      braceLocation &&
      locationKey(braceLocation, axes) === key
  )?.id
}

export const withLayerComments = (
  project: KumikoProjectRecord,
  source: KumikoProjectUfoSource,
  glyph: KumikoGlyphRecord,
  storedComments: unknown[] | undefined
): KumikoGlyphRecord => {
  const layerId = resolvePulledLayerId(project, source, glyph.layers)
  const layer = glyph.layers[layerId]
  if (!layer) return glyph
  const ufo = readLayerUfoSource(layer)
  const { comments, rest: lib } = takeStoredComments(
    { ...ufo.lib, [GLYPH_COMMENTS_KEY]: storedComments },
    layerId
  )
  return {
    ...glyph,
    comments: replaceCommentsOfLayer(
      glyph,
      layerId,
      findSourceIdAtLocation(project, {}),
      comments
    ),
    layers: {
      ...glyph.layers,
      [layerId]: {
        ...layer,
        sourceData: { ...layer.sourceData, ufo: { ...ufo, lib } },
      },
    },
  }
}

export const ufoGlyphToGlyphData = (input: {
  project: KumikoProjectRecord
  activeUfoId: string
  record: UfoGlyphRecord
  text: string
  existing?: KumikoGlyphRecord
  remoteBlobSha: string | null
  production?: string | null
}): GlyphData => {
  const { source, defaultLayer } = getUfoSource(
    input.project,
    input.activeUfoId
  )
  const resolveBounds = buildBoundsResolver([input.record])
  const layerContent = glyphRecordToLayerContent(input.record, resolveBounds)
  const content = omitLegacyLayerComponents(layerContent)
  const existingGlyph = input.existing
    ? kumikoGlyphRecordToGlyphData(input.existing)
    : null
  const sourceHash = hashString(input.text)
  const braceLocation = isBraceUfo(source)
    ? listDesignspaceMasters(input.project).find(
        ({ ufo }) => ufo.ufoId === source.ufoId
      )?.location
    : undefined
  const pulledLayerId = resolvePulledLayerId(
    input.project,
    source,
    existingGlyph?.layers
  )
  const layerId =
    (!existingGlyph?.layers?.[pulledLayerId] &&
      braceLocation &&
      findOwnBraceLayerId(input.project, existingGlyph, braceLocation)) ||
    pulledLayerId
  const existingLayer = existingGlyph?.layers?.[layerId]
  const { comments: pulledComments, rest: lib } = takeStoredComments(
    input.record.lib,
    layerId
  )
  const layer: GlyphLayerData = {
    id: layerId,
    name:
      existingLayer?.name ?? input.project.sources?.[layerId]?.name ?? layerId,
    ...(braceLocation
      ? {
          type: 'brace',
          associatedMasterId: findSourceIdAtLocation(input.project, {}),
          braceLocation,
        }
      : { type: 'master', associatedMasterId: layerId }),
    background: existingLayer?.background ?? null,
    ...content,
    sourceData: {
      ...existingLayer?.sourceData,
      ufo: {
        ufoId: source.ufoId,
        layerId: defaultLayer.layerId,
        glyphDir: defaultLayer.glyphDir,
        fileName: input.record.fileName,
        sourceHash,
        remoteBlobSha: input.remoteBlobSha,
        note: input.record.note,
        lib: braceLocation ? input.record.lib : lib,
        glifStyle: input.record.glifStyle ?? null,
      },
    },
    image: input.record.image
      ? {
          ...input.record.image,
          color: parseUfoColor(input.record.image.color),
        }
      : null,
  }

  // Such a file has the outlines of one layer and nothing else of the glyph.
  if (braceLocation && existingGlyph) {
    return {
      ...existingGlyph,
      layerOrder: [...new Set([...(existingGlyph.layerOrder ?? []), layerId])],
      layers: { ...existingGlyph.layers, [layerId]: layer },
    }
  }

  const layers = { ...existingGlyph?.layers, [layerId]: layer }
  return {
    ...(existingGlyph ?? {}),
    ...readPulledGlyphFields(lib, { layers }),
    comments: replaceCommentsOfLayer(
      existingGlyph ?? {},
      layerId,
      findSourceIdAtLocation(input.project, {}),
      pulledComments
    ),
    id: input.record.glyphName,
    name: existingGlyph?.name ?? input.record.glyphName,
    displayName: existingGlyph?.displayName ?? null,
    activeLayerId: layerId,
    layerOrder: [
      layerId,
      ...(existingGlyph?.layerOrder ?? []).filter(
        (existingId) => existingId !== layerId
      ),
    ],
    layers,
    unicodes: input.record.unicodes,
    production:
      input.production === undefined
        ? existingGlyph?.production
        : input.production,
    export: existingGlyph?.export ?? true,
    sourceData: {
      ...existingGlyph?.sourceData,
      ufo: {
        ...asPlainRecord(existingGlyph?.sourceData?.ufo),
        fileName: input.record.fileName,
        sourceHash,
        remoteBlobSha: input.remoteBlobSha,
      },
    },
  }
}
