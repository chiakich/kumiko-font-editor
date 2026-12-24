import {
  type GlyphsDocument,
  type OpenStepValue,
} from '@/lib/fontFormats/glyphsDocument'
import { buildGlyphsFeatureFields } from '@/lib/fontFormats/glyphsFeatures'
import { renameAxisKeys } from '@/font/renameAxes'
import { writeGlyphsFontInfo } from '@/lib/fontFormats/glyphsFontInfo'
import { writeGlyphsParameters } from '@/lib/fontFormats/glyphsParameters'
import {
  readGlyphsMasterGuide,
  readGlyphsMasterGuidelines,
} from '@/lib/fontFormats/glyphsImport'
import { reuseUnchangedGuides } from '@/lib/fontFormats/guidelineRecords'
import { putStoredComments } from '@/lib/glyph/glyphComments'
import { withoutReviewMark } from '@/lib/glyph/glyphReview'
import { withStrokes } from '@/lib/strokes/strokeRecords'
import {
  writeGlyphsLayerPlace,
  type GlyphsPlaceContext,
} from '@/lib/fontFormats/glyphsAxes'
import {
  ONLY_MASTER_ID,
  buildGlyphsMasterFields,
  describeGlyphsAxes,
  type GlyphsSourceDocument,
} from '@/lib/fontFormats/glyphsMasters'
import {
  readGlyphsOriginLine,
  writeGlyphsVerticalMetrics,
} from '@/lib/fontFormats/glyphsVerticalMetrics'
import {
  buildGlyphsKerning,
  makeGlyphsKerningGroupFields,
  type GlyphsKerningGroupFields,
} from '@/lib/fontFormats/glyphsKerning'
import {
  getComponentMatrix,
  isIdentityComponentMatrix,
} from '@/domain/componentTransform'
import {
  getNodeSegmentType,
  getNodeType,
  isOffCurveNode,
} from '@/domain/glyphGeometry'
import type {
  FontData,
  GlyphData,
  GlyphGuideline,
  GlyphImage,
  GlyphLayerData,
  GlyphLayerContent,
  GlyphSourceData,
  PathNode,
} from '@/domain'
import { nearestGlyphsLabelColorIndex } from '@/lib/color/kumikoColor'
import {
  getGlyphUnicodes,
  getPrimaryGlyphUnicode,
} from '@/lib/glyph/glyphUnicode'

// A pre-formatted OpenStep token emitted verbatim (no quoting, no re-indent).
// Used for Glyphs 3 compact tuples like `(302,128,l)` and `pos = (250,700)`,
// which must stay inline rather than being expanded by the array serializer.
class RawGlyphsValue {
  readonly raw: string
  constructor(raw: string) {
    this.raw = raw
  }
}

const quoteString = (value: string) => {
  // Digits without quotes are read as a number.
  if (/^[A-Za-z0-9._/-]+$/.test(value) && !/^[-+.\d]+$/.test(value)) {
    return value
  }

  return `"${value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')}"`
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const sourceGlyphsFields = (
  sourceData: GlyphSourceData | null | undefined
): Record<string, unknown> =>
  asRecord(asRecord(sourceData).glyphs).fields
    ? asRecord(asRecord(asRecord(sourceData).glyphs).fields)
    : {}

const sourceGlyphsNodeExtraTokens = (
  sourceData: GlyphSourceData | null | undefined
) => {
  const tokens = sourceGlyphsFields(sourceData).nodeExtraTokens
  return Array.isArray(tokens) ? tokens.map(String) : []
}

const sourceGlyphsNodeTupleExtra = (
  sourceData: GlyphSourceData | null | undefined
) => {
  const extra = sourceGlyphsFields(sourceData).nodeTupleExtra
  return Array.isArray(extra) ? extra : []
}

const hasRecordEntries = (value: Record<string, unknown> | null | undefined) =>
  Boolean(value && Object.keys(value).length > 0)

const assignOptional = (
  target: Record<string, unknown>,
  key: string,
  value: unknown
) => {
  if (value === undefined || value === null) {
    delete target[key]
  } else {
    target[key] = value
  }
}

const serializeGlyphsImage = (image: GlyphImage): Record<string, unknown> => {
  const customData = asRecord(image.customData)
  const xScale = image.xScale ?? 1
  const xyScale = image.xyScale ?? 0
  const yxScale = image.yxScale ?? 0
  const yScale = image.yScale ?? 1
  const xOffset = image.xOffset ?? 0
  const yOffset = image.yOffset ?? 0
  return {
    ...customData,
    path: image.fileName,
    transform: `{${xScale}, ${xyScale}, ${yxScale}, ${yScale}, ${xOffset}, ${yOffset}}`,
  }
}

const serializeOpenStepValueToChunks = (
  value: unknown,
  chunks: string[],
  indentLevel = 0
) => {
  const indent = '  '.repeat(indentLevel)
  const childIndent = '  '.repeat(indentLevel + 1)

  if (value instanceof RawGlyphsValue) {
    chunks.push(value.raw)
    return
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      chunks.push('()')
      return
    }

    chunks.push('(\n')
    value.forEach((item, index) => {
      chunks.push(childIndent)
      serializeOpenStepValueToChunks(item, chunks, indentLevel + 1)
      chunks.push(index === value.length - 1 ? '\n' : ',\n')
    })
    chunks.push(indent, ')')
    return
  }

  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(
      ([, entryValue]) => entryValue !== undefined && entryValue !== null
    )
    if (entries.length === 0) {
      chunks.push('{}')
      return
    }

    chunks.push('{\n')
    entries.forEach(([key, entryValue], index) => {
      chunks.push(childIndent, quoteString(key), ' = ')
      serializeOpenStepValueToChunks(entryValue, chunks, indentLevel + 1)
      chunks.push(index === entries.length - 1 ? ';\n' : ';\n')
    })
    chunks.push(indent, '}')
    return
  }

  if (typeof value === 'string') {
    chunks.push(quoteString(value))
    return
  }

  if (typeof value === 'number') {
    chunks.push(String(value))
    return
  }

  if (typeof value === 'boolean') {
    chunks.push(value ? '1' : '0')
    return
  }

  chunks.push('""')
}

export const serializeOpenStepValue = (value: unknown) => {
  const chunks: string[] = []
  serializeOpenStepValueToChunks(value, chunks, 0)
  return chunks.join('')
}

const getG2NodeKeyword = (node: PathNode) => {
  const segmentType = getNodeSegmentType(node)
  return segmentType === 'quadratic'
    ? 'QCURVE'
    : segmentType === 'cubic'
      ? 'CURVE'
      : 'LINE'
}

const serializeGlyphNode = (node: PathNode) => {
  const coords = `${Math.round(node.x)} ${Math.round(node.y)}`
  const extra = sourceGlyphsNodeExtraTokens(node.sourceData)
  const extraText = extra.length > 0 ? ` ${extra.join(' ')}` : ''

  if (isOffCurveNode(node)) {
    return `${coords} OFFCURVE${extraText}`
  }

  const keyword = getG2NodeKeyword(node)
  const smooth = getNodeType(node) === 'smooth' ? ' SMOOTH' : ''
  return `${coords} ${keyword}${smooth}${extraText}`
}

const serializeLayerPaths = (layer: GlyphLayerData) =>
  layer.paths.map((path) => ({
    ...sourceGlyphsFields(path.sourceData),
    ...(path.identifier ? { identifier: path.identifier } : {}),
    ...(path.name ? { name: path.name } : {}),
    ...(hasRecordEntries(path.customData) ? { userData: path.customData } : {}),
    closed: path.closed ? 1 : 0,
    nodes: path.nodes.map((node) => serializeGlyphNode(node)),
  }))

const formatPointTuple = (x: number, y: number) =>
  `{${Math.round(x)}, ${Math.round(y)}}`

const serializeLayerComponents = (layer: GlyphLayerData) =>
  layer.componentRefs.map((component) => {
    const matrix = getComponentMatrix(component)
    return {
      ...sourceGlyphsFields(component.sourceData),
      name: component.glyphId,
      ...(component.identifier ? { identifier: component.identifier } : {}),
      ...(hasRecordEntries(component.customData)
        ? { userData: component.customData }
        : {}),
      ...(component.autoAlign === undefined || component.autoAlign === null
        ? {}
        : { automaticAlignment: component.autoAlign ? 1 : 0 }),
      ...(isIdentityComponentMatrix(matrix)
        ? {}
        : {
            transform: `{${matrix.a}, ${matrix.b}, ${matrix.c}, ${matrix.d}, ${Math.round(matrix.e)}, ${Math.round(matrix.f)}}`,
          }),
    }
  })

const serializeLayerAnchors = (layer: GlyphLayerData) =>
  layer.anchors.map((anchor) => ({
    ...sourceGlyphsFields(anchor.sourceData),
    name: anchor.name,
    ...(anchor.identifier ? { identifier: anchor.identifier } : {}),
    ...(hasRecordEntries(anchor.customData)
      ? { userData: anchor.customData }
      : {}),
    position: formatPointTuple(anchor.x, anchor.y),
  }))

// Guides are often placed between units.
const roundGuide = (value: number) => Math.round(value * 1000) / 1000

const serializeGuides = (guidelines: GlyphGuideline[]) =>
  guidelines.map((guide) => ({
    ...sourceGlyphsFields(guide.sourceData),
    position: `{${roundGuide(guide.x)}, ${roundGuide(guide.y)}}`,
    angle: guide.angle,
    locked: guide.locked ? 1 : 0,
    ...(guide.identifier ? { identifier: guide.identifier } : {}),
    ...(guide.name ? { name: guide.name } : {}),
    ...(hasRecordEntries(guide.customData)
      ? { userData: guide.customData }
      : {}),
  }))

// --- Glyphs 3 native geometry (shapes + tuple nodes) ------------------------

export type GlyphsFormatVersion = 2 | 3

export interface GlyphsExportWarning {
  code: 'glyphs3-shear-transform-unverified'
  glyphId: string
  layerId: string
  componentId: string
  message: string
}

// A Glyphs 3 source declares `.formatVersion = 3`; .glyphspackage is always G3.
export const detectGlyphsFormatVersion = (
  document: Record<string, unknown> | null | undefined
): GlyphsFormatVersion =>
  document && Number(document['.formatVersion']) >= 3 ? 3 : 2

export const getGlyphExportWarnings = (
  glyph: GlyphData,
  formatVersion: GlyphsFormatVersion
): GlyphsExportWarning[] => {
  if (formatVersion < 3) {
    return []
  }

  return Object.values(glyph.layers ?? {}).flatMap((layer) =>
    layer.componentRefs
      .filter((component) => {
        const matrix = getComponentMatrix(component)
        return matrix.b !== 0 || matrix.c !== 0
      })
      .map((component) => ({
        code: 'glyphs3-shear-transform-unverified' as const,
        glyphId: glyph.id,
        layerId: layer.id,
        componentId: component.id,
        message:
          'Glyphs 3 export uses a matrix transform to preserve component shear; verify save/reopen behavior in Glyphs for this file.',
      }))
  )
}

export const getGlyphsExportWarnings = (
  fontData: FontData,
  formatVersion: GlyphsFormatVersion
): GlyphsExportWarning[] =>
  Object.values(fontData.glyphs).flatMap((glyph) =>
    getGlyphExportWarnings(glyph, formatVersion)
  )

const getG3OnCurveCode = (node: PathNode) => {
  const segmentType = getNodeSegmentType(node)
  const base =
    segmentType === 'quadratic' ? 'q' : segmentType === 'cubic' ? 'c' : 'l'
  return getNodeType(node) === 'smooth' ? `${base}s` : base
}

// Glyphs 3 node: compact tuple `(x,y,type)` with type l/ls/c/cs/o/q.
const serializeG3Node = (node: PathNode) => {
  const coords = `${Math.round(node.x)},${Math.round(node.y)}`
  const code = isOffCurveNode(node) ? 'o' : getG3OnCurveCode(node)
  const extra = sourceGlyphsNodeTupleExtra(node.sourceData)
  return new RawGlyphsValue(
    `(${[coords, code, ...extra.map((value) => serializeOpenStepValue(value))].join(',')})`
  )
}

const serializeLayerShapesG3 = (layer: GlyphLayerData) => {
  const contours = layer.paths.map((path) => ({
    ...sourceGlyphsFields(path.sourceData),
    ...(path.identifier ? { identifier: path.identifier } : {}),
    ...(path.name ? { name: path.name } : {}),
    ...(hasRecordEntries(path.customData) ? { userData: path.customData } : {}),
    closed: path.closed ? 1 : 0,
    nodes: path.nodes.map((node) => serializeG3Node(node)),
  }))

  const components = layer.componentRefs.map((component) => {
    // Read pos/scale/angle straight from the ref fields. The folded matrix would
    // mix rotation into the diagonal, so it cannot be reused for `scale` here.
    // Keep the compact native fields when possible, but fall back to the full
    // component matrix for sheared refs so Glyphs 3 exports remain lossless.
    const matrix = getComponentMatrix(component)
    const hasShear = matrix.b !== 0 || matrix.c !== 0
    if (hasShear) {
      return {
        ...sourceGlyphsFields(component.sourceData),
        ref: component.glyphId,
        ...(component.identifier ? { identifier: component.identifier } : {}),
        ...(hasRecordEntries(component.customData)
          ? { userData: component.customData }
          : {}),
        ...(component.autoAlign === undefined || component.autoAlign === null
          ? {}
          : { automaticAlignment: component.autoAlign ? 1 : 0 }),
        transform: new RawGlyphsValue(
          `(${matrix.a},${matrix.b},${matrix.c},${matrix.d},${Math.round(matrix.e)},${Math.round(matrix.f)})`
        ),
      }
    }
    const x = Math.round(matrix.e)
    const y = Math.round(matrix.f)
    const hasScale = matrix.a !== 1 || matrix.d !== 1
    return {
      ...sourceGlyphsFields(component.sourceData),
      ref: component.glyphId,
      ...(component.identifier ? { identifier: component.identifier } : {}),
      ...(hasRecordEntries(component.customData)
        ? { userData: component.customData }
        : {}),
      ...(component.autoAlign === undefined || component.autoAlign === null
        ? {}
        : { automaticAlignment: component.autoAlign ? 1 : 0 }),
      ...(x !== 0 || y !== 0 ? { pos: new RawGlyphsValue(`(${x},${y})`) } : {}),
      ...(hasScale
        ? {
            scale: new RawGlyphsValue(`(${matrix.a},${matrix.d})`),
          }
        : {}),
      ...(component.rotation ? { angle: component.rotation } : {}),
    }
  })

  return [...contours, ...components]
}

const serializeLayerAnchorsG3 = (layer: GlyphLayerData) =>
  layer.anchors.map((anchor) => ({
    ...sourceGlyphsFields(anchor.sourceData),
    name: anchor.name,
    ...(anchor.identifier ? { identifier: anchor.identifier } : {}),
    ...(hasRecordEntries(anchor.customData)
      ? { userData: anchor.customData }
      : {}),
    pos: new RawGlyphsValue(
      `(${Math.round(anchor.x)},${Math.round(anchor.y)})`
    ),
  }))

const serializeGuidesG3 = (guidelines: GlyphGuideline[]) =>
  guidelines.map((guide) => ({
    ...sourceGlyphsFields(guide.sourceData),
    pos: new RawGlyphsValue(`(${roundGuide(guide.x)},${roundGuide(guide.y)})`),
    ...(guide.angle ? { angle: guide.angle } : {}),
    ...(guide.locked ? { locked: 1 } : {}),
    ...(guide.identifier ? { identifier: guide.identifier } : {}),
    ...(guide.name ? { name: guide.name } : {}),
    ...(hasRecordEntries(guide.customData)
      ? { userData: guide.customData }
      : {}),
  }))

const isEmptyLayerContent = (content: GlyphLayerContent) =>
  content.paths.length === 0 &&
  content.componentRefs.length === 0 &&
  content.anchors.length === 0 &&
  content.guidelines.length === 0

const layerContentAsGlyphLayer = (
  content: GlyphLayerContent
): GlyphLayerData => ({
  id: 'background',
  name: 'background',
  paths: content.paths,
  componentRefs: content.componentRefs,
  anchors: content.anchors,
  guidelines: content.guidelines,
  metrics: content.metrics,
})

const serializeGlyphsBackground = (
  content: GlyphLayerContent,
  formatVersion: GlyphsFormatVersion
): Record<string, unknown> => {
  const layer = layerContentAsGlyphLayer(content)
  if (formatVersion >= 3) {
    return {
      width: Math.round(content.metrics.width),
      shapes: serializeLayerShapesG3(layer),
      anchors: serializeLayerAnchorsG3(layer),
      guides: serializeGuidesG3(layer.guidelines),
    }
  }
  return {
    width: Math.round(content.metrics.width),
    paths: serializeLayerPaths(layer),
    components: serializeLayerComponents(layer),
    anchors: serializeLayerAnchors(layer),
    guideLines: serializeGuides(layer.guidelines),
  }
}

export const applyLayerEdits = (
  targetLayer: Record<string, unknown>,
  layer: GlyphLayerData,
  formatVersion: GlyphsFormatVersion = 2,
  context?: GlyphsRecordContext
) => {
  Object.assign(targetLayer, sourceGlyphsFields(layer.sourceData))
  targetLayer.layerId = layer.id
  targetLayer.associatedMasterId = layer.associatedMasterId ?? layer.id
  targetLayer.name = layer.name
  targetLayer.width = Math.round(layer.metrics.width)
  writeGlyphsVerticalMetrics(
    targetLayer,
    layer,
    context?.originLines.get(layer.associatedMasterId ?? layer.id)
  )
  if (targetLayer.color === undefined) {
    assignOptional(
      targetLayer,
      'color',
      nearestGlyphsLabelColorIndex(layer.color)
    )
  }
  assignOptional(
    targetLayer,
    'locked',
    layer.locked === undefined ? undefined : layer.locked ? 1 : 0
  )
  assignOptional(
    targetLayer,
    'visible',
    layer.visible === undefined ? undefined : layer.visible ? 1 : 0
  )
  const customData = withStrokes(layer.customData, layer.paths)
  if (hasRecordEntries(customData)) {
    targetLayer.userData = customData
  } else {
    delete targetLayer.userData
  }
  if (layer.image) {
    targetLayer.backgroundImage = serializeGlyphsImage(layer.image)
  } else {
    delete targetLayer.backgroundImage
    delete targetLayer.image
  }
  if (layer.background && !isEmptyLayerContent(layer.background)) {
    targetLayer.background = serializeGlyphsBackground(
      layer.background,
      formatVersion
    )
  } else {
    delete targetLayer.background
  }
  if (layer.hints && layer.hints.length > 0) {
    targetLayer.hints = layer.hints
  } else {
    delete targetLayer.hints
  }
  if (context && context.place.axisNames.length > 0) {
    const { braceLocation, bracketAxisRules } = layer
    const renamedLayer = {
      name: layer.name,
      braceLocation:
        braceLocation && renameAxisKeys(braceLocation, context.renamedAxes),
      bracketAxisRules:
        bracketAxisRules &&
        renameAxisKeys(bracketAxisRules, context.renamedAxes),
    }
    writeGlyphsLayerPlace(targetLayer, renamedLayer, {
      ...context.place,
      masterLocation:
        context.locations.get(layer.associatedMasterId ?? layer.id) ??
        context.defaults,
    })
  }

  if (formatVersion >= 3) {
    targetLayer.shapes = serializeLayerShapesG3(layer)
    targetLayer.anchors = serializeLayerAnchorsG3(layer)
    targetLayer.guides = serializeGuidesG3(layer.guidelines)
    // Drop any stale Glyphs 2 keys carried over from the source layer.
    delete targetLayer.paths
    delete targetLayer.components
    delete targetLayer.guideLines
    return
  }

  targetLayer.paths = serializeLayerPaths(layer)
  targetLayer.components = serializeLayerComponents(layer)
  targetLayer.anchors = serializeLayerAnchors(layer)
  targetLayer.guideLines = serializeGuides(layer.guidelines)
  delete targetLayer.guides
}

// Keys a raw .glyphs record can be matched by, most-unique first. glyphname is
// unique; unicode can be shared by multiple glyphs so it is only a fallback.
const getRawGlyphMatchKeys = (rawGlyph: Record<string, unknown>) => {
  const keys: string[] = []
  const glyphname = rawGlyph.glyphname
  if (typeof glyphname === 'string' && glyphname.length > 0) {
    keys.push(glyphname.toLowerCase())
  }
  const unicode = rawGlyph.unicode
  if (typeof unicode === 'string' && unicode.length > 0) {
    keys.push(`uni${unicode}`.toLowerCase())
  }
  return keys
}

const buildLayerMap = (layers: Array<Record<string, unknown>>) =>
  new Map(
    layers.map((layer, index) => [
      String(
        layer.layerId ??
          layer.associatedMasterId ??
          layer.name ??
          `layer_${index}`
      ),
      layer,
    ])
  )

const nameFeatureFields = (
  features: OpenStepValue[],
  formatVersion: GlyphsFormatVersion
) =>
  features.map((entry) => {
    const { name, tag, ...rest } = asRecord(entry) as Record<
      string,
      OpenStepValue | undefined
    >
    return { ...rest, [formatVersion === 3 ? 'tag' : 'name']: tag ?? name }
  })

export interface GlyphsDocumentOptions {
  formatVersion: GlyphsFormatVersion
  source?: GlyphsSourceDocument
}

const writeMasterGuides = (
  master: Record<string, unknown>,
  guidelines: GlyphGuideline[] | undefined,
  formatVersion: GlyphsFormatVersion
): Record<string, unknown> => {
  if (!guidelines) return master
  const [key, serialize] =
    formatVersion === 3
      ? (['guides', serializeGuidesG3] as const)
      : (['guideLines', serializeGuides] as const)
  const rawGuides = master[key]
  const list = reuseUnchangedGuides(
    guidelines,
    Array.isArray(rawGuides) ? rawGuides : [],
    readGlyphsMasterGuide,
    (guide) => serialize([guide])[0]
  )
  const next = { ...master, [key]: list }
  // Emptied by the user. Otherwise it was empty in the file.
  if (list.length === 0 && readGlyphsMasterGuidelines(master).guidelines) {
    delete next[key]
  }
  return next
}

const buildMasters = (input: Parameters<typeof buildGlyphsMasterFields>[0]) => {
  const { fields, masterIds } = buildGlyphsMasterFields(input)
  const { fontMasters } = input.metadata
  const parameters = writeGlyphsParameters(
    fields as Record<string, unknown>,
    fields.fontMaster as Record<string, unknown>[],
    input.fontData.fontInfo,
    Array.isArray(fontMasters)
      ? (fontMasters[0] as Record<string, unknown> | undefined)
      : undefined
  )
  return { fields, masterIds, parameters }
}

export const createBaseGlyphsDocument = (
  fontData: FontData,
  projectMetadata: Record<string, unknown> | null,
  { formatVersion, source }: GlyphsDocumentOptions
): GlyphsDocument => {
  const metadata = { ...source?.fields, ...projectMetadata }
  const listOf = (key: string) =>
    Array.isArray(metadata[key]) ? (metadata[key] as OpenStepValue[]) : []
  const featureFields = buildGlyphsFeatureFields(fontData.openTypeFeatures)
  const sameVersionFields =
    source?.formatVersion === formatVersion
      ? (source.fields as GlyphsDocument)
      : {}
  const { fields, masterIds, parameters } = buildMasters({
    fontData,
    metadata,
    formatVersion,
    source,
  })
  return {
    ...sameVersionFields,
    '.formatVersion': formatVersion === 3 ? 3 : undefined,
    familyName:
      fontData.fontInfo?.familyName ??
      (typeof metadata.familyName === 'string'
        ? metadata.familyName
        : 'Untitled'),
    unitsPerEm:
      fontData.unitsPerEm ??
      (typeof metadata.unitsPerEm === 'number' ? metadata.unitsPerEm : 1000),
    featurePrefixes:
      featureFields?.featurePrefixes ?? listOf('featurePrefixes'),
    classes: featureFields?.classes ?? listOf('classes'),
    features: nameFeatureFields(
      featureFields?.features ?? listOf('features'),
      formatVersion
    ),
    ...fields,
    fontMaster: parameters.fontMaster.map((master, index) =>
      writeMasterGuides(
        master,
        fontData.sources?.[masterIds[index]]?.guidelines,
        formatVersion
      )
    ) as GlyphsDocument['fontMaster'],
    ...(writeGlyphsFontInfo(
      { ...sameVersionFields, customParameters: parameters.customParameters },
      fontData.fontInfo,
      metadata,
      formatVersion,
      source?.isFullyRead
    ) as GlyphsDocument),
    // Projects from before kerning was read keep what the file had.
    ...(fontData.kerningPairs && {
      [formatVersion === 3 ? 'kerningLTR' : 'kerning']: buildGlyphsKerning(
        fontData,
        masterIds
      ),
    }),
    glyphs: [],
  }
}

// What the record of a glyph needs to know about its font.
export interface GlyphsRecordContext {
  groupFields: GlyphsKerningGroupFields
  // Where each master is on the axes.
  locations: ReadonlyMap<string, Record<string, number>>
  defaults: Record<string, number>
  // From where the file counts vertical origins, by master.
  originLines: ReadonlyMap<string, number | undefined>
  // Of older projects: from the project's names to those of the file.
  renamedAxes: Record<string, string>
  place: Omit<GlyphsPlaceContext, 'masterLocation'>
}

export const makeGlyphsRecordContext = (
  fontData: FontData,
  projectMetadata: Record<string, unknown> | null,
  { formatVersion, source }: GlyphsDocumentOptions
): GlyphsRecordContext => {
  const input = {
    fontData,
    metadata: { ...source?.fields, ...projectMetadata },
    formatVersion,
    source,
  }
  const info = describeGlyphsAxes(input)
  const { fields, masterIds, parameters } = buildMasters(input)
  const { axisNames, isFromG2, defaults, renamed } = info
  return {
    groupFields: makeGlyphsKerningGroupFields(fontData, formatVersion),
    renamedAxes: renamed,
    locations: new Map(
      Object.entries(info.fontData.sources ?? {}).map(([id, { location }]) => [
        id,
        { ...defaults, ...location },
      ])
    ),
    defaults,
    originLines: new Map(
      masterIds.map((id, index) => [
        id,
        readGlyphsOriginLine(parameters.fontMaster[index], fields.metrics),
      ])
    ),
    place: { axisNames, formatVersion, isFromG2 },
  }
}

// Glyphs knows the layer of a master by the id of the master, and cannot read
// a layer that belongs to none.
const withMasterLayerIds = (
  layers: Record<string, GlyphLayerData>,
  masterIds: string[]
): Record<string, GlyphLayerData> => {
  const [firstId = ONLY_MASTER_ID] = masterIds
  const isMaster = (id: string | null | undefined): id is string =>
    Boolean(id) && masterIds.includes(id!)
  const taken = new Set<string>()
  const hasOnlyMaster =
    masterIds.length < 2 &&
    !Object.values(layers).some(
      ({ type, id, associatedMasterId }) =>
        (type ?? 'master') === 'master' &&
        [associatedMasterId, id].some(isMaster)
    )
  return Object.fromEntries(
    Object.entries(layers).flatMap(([key, layer]) => {
      const { associatedMasterId } = layer
      const masterId = [associatedMasterId, layer.id].find(isMaster)
      if ((layer.type ?? 'master') === 'master') {
        const id = masterId ?? (hasOnlyMaster ? firstId : null)
        if (id && !taken.has(id)) {
          taken.add(id)
          return [[key, { ...layer, id, associatedMasterId: id }]]
        }
        if (!id) return []
      }
      const isOrphan = associatedMasterId && !masterId && masterIds.length > 0
      return isOrphan
        ? []
        : [[key, { ...layer, associatedMasterId: masterId ?? firstId }]]
    })
  )
}

const serializeUnicodes = (
  unicodes: string[],
  formatVersion: GlyphsFormatVersion
) => {
  if (unicodes.length === 0) return null
  if (formatVersion === 2) return new RawGlyphsValue(`"${unicodes.join(',')}"`)
  const codes = unicodes.map((unicode) => Number.parseInt(unicode, 16))
  return codes.length === 1
    ? codes[0]
    : new RawGlyphsValue(`(${codes.join(',')})`)
}

export const createGlyphsRecordFromFontDataGlyph = (
  rawGlyph: Record<string, unknown> | undefined,
  glyph: GlyphData,
  formatVersion: GlyphsFormatVersion = 2,
  context?: GlyphsRecordContext
) => {
  const source = {
    ...(rawGlyph ?? {}),
    ...sourceGlyphsFields(glyph.sourceData),
  }
  const patchedGlyph: Record<string, unknown> = {
    ...source,
    ...context?.groupFields(glyph.id, source),
    glyphname: glyph.id,
    export: glyph.export === false ? 0 : 1,
  }
  assignOptional(
    patchedGlyph,
    'color',
    nearestGlyphsLabelColorIndex(glyph.color)
  )
  assignOptional(
    patchedGlyph,
    'unicode',
    serializeUnicodes(getGlyphUnicodes(glyph), formatVersion)
  )
  assignOptional(patchedGlyph, 'category', glyph.category)
  assignOptional(patchedGlyph, 'subCategory', glyph.subCategory)
  assignOptional(patchedGlyph, 'note', glyph.note)
  assignOptional(patchedGlyph, 'leftMetricsKey', glyph.leftMetricsKey)
  assignOptional(patchedGlyph, 'rightMetricsKey', glyph.rightMetricsKey)
  assignOptional(patchedGlyph, 'widthMetricsKey', glyph.widthMetricsKey)
  // Keep the source production name when the in-memory glyph has none.
  assignOptional(
    patchedGlyph,
    'production',
    glyph.production ?? rawGlyph?.production
  )

  const rawLayers = Array.isArray(rawGlyph?.layers)
    ? (rawGlyph.layers as Array<Record<string, unknown>>)
    : []
  const layerMap = buildLayerMap(rawLayers)
  const layerOrder = glyph.layerOrder ?? [glyph.activeLayerId ?? 'default']
  const glyphLayers = context
    ? withMasterLayerIds(glyph.layers ?? {}, [...context.locations.keys()])
    : (glyph.layers ?? {})
  const userData = putStoredComments(
    withoutReviewMark(glyph) ?? null,
    glyph.comments ?? [],
    null,
    (masterId) => glyphLayers[masterId]?.id ?? masterId
  )
  if (userData && hasRecordEntries(userData)) {
    patchedGlyph.userData = userData
  } else {
    delete patchedGlyph.userData
  }
  const patchedLayers: Array<Record<string, unknown>> = []

  for (const rawLayer of rawLayers) {
    const layerId = String(
      rawLayer.layerId ??
        rawLayer.associatedMasterId ??
        rawLayer.name ??
        `layer_${patchedLayers.length}`
    )
    const editedLayer = glyphLayers[layerId]
    if (!editedLayer) {
      patchedLayers.push(rawLayer)
      continue
    }

    const patchedLayer = { ...rawLayer }
    applyLayerEdits(patchedLayer, editedLayer, formatVersion, context)
    patchedLayers.push(patchedLayer)
    layerMap.delete(layerId)
  }

  for (const layerId of layerOrder) {
    const layer = glyphLayers[layerId]
    if (!layer) {
      continue
    }

    if (
      patchedLayers.some(
        (candidate) =>
          String(
            candidate.layerId ?? candidate.associatedMasterId ?? candidate.name
          ) === layer.id
      )
    ) {
      continue
    }

    const patchedLayer: Record<string, unknown> = {
      layerId: layer.id,
      associatedMasterId: layer.associatedMasterId ?? layer.id,
    }
    applyLayerEdits(patchedLayer, layer, formatVersion, context)
    patchedLayers.push(patchedLayer)
  }

  patchedGlyph.layers = patchedLayers
  return patchedGlyph
}

export const createGlyphsDocumentFromFontData = (
  fontData: FontData,
  projectMetadata: Record<string, unknown> | null,
  formatVersion: GlyphsFormatVersion
): GlyphsDocument => {
  const document = createBaseGlyphsDocument(fontData, projectMetadata, {
    formatVersion,
  })
  const context = makeGlyphsRecordContext(fontData, projectMetadata, {
    formatVersion,
  })
  document.glyphs = Object.values(fontData.glyphs).map((glyph) =>
    createGlyphsRecordFromFontDataGlyph(
      undefined,
      glyph,
      formatVersion,
      context
    )
  ) as GlyphsDocument['glyphs']
  return document
}

const serializeGlyphsArrayToChunks = (
  rawGlyphs: Array<Record<string, unknown>>,
  fontData: FontData,
  chunks: string[],
  indentLevel: number,
  formatVersion: GlyphsFormatVersion,
  projectMetadata: Record<string, unknown> | null
) => {
  const indent = '  '.repeat(indentLevel)
  const childIndent = '  '.repeat(indentLevel + 1)
  const glyphValues = Object.values(fontData.glyphs)
  const glyphsById = new Map(glyphValues.map((glyph) => [glyph.id, glyph]))
  // Match keys → unique glyph id. glyph.id is the canonical glyphname; unicode
  // can be shared, so the first glyph to claim it wins.
  const idByMatchKey = new Map<string, string>()
  for (const glyph of glyphValues) {
    const register = (key: string) => {
      if (key && !idByMatchKey.has(key)) {
        idByMatchKey.set(key, glyph.id)
      }
    }
    register(glyph.id.toLowerCase())
    const primaryUnicode = getPrimaryGlyphUnicode(glyph)
    if (primaryUnicode) {
      register(`uni${primaryUnicode}`.toLowerCase())
    }
  }
  const seenGlyphIds = new Set<string>()
  const context = makeGlyphsRecordContext(fontData, projectMetadata, {
    formatVersion,
  })

  chunks.push('(\n')

  let wroteAny = false
  for (const rawGlyph of rawGlyphs) {
    const matchedId = getRawGlyphMatchKeys(rawGlyph)
      .map((key) => idByMatchKey.get(key))
      .find((id): id is string => Boolean(id))
    const editedGlyph = matchedId ? glyphsById.get(matchedId) : undefined
    const valueToWrite = editedGlyph
      ? createGlyphsRecordFromFontDataGlyph(
          rawGlyph,
          editedGlyph,
          formatVersion,
          context
        )
      : rawGlyph

    chunks.push(childIndent)
    serializeOpenStepValueToChunks(valueToWrite, chunks, indentLevel + 1)
    chunks.push(',\n')
    wroteAny = true
    if (matchedId) {
      seenGlyphIds.add(matchedId)
    }
  }

  for (const glyph of glyphValues) {
    if (seenGlyphIds.has(glyph.id)) {
      continue
    }

    chunks.push(childIndent)
    serializeOpenStepValueToChunks(
      createGlyphsRecordFromFontDataGlyph(
        undefined,
        glyph,
        formatVersion,
        context
      ),
      chunks,
      indentLevel + 1
    )
    chunks.push(',\n')
    wroteAny = true
  }

  if (wroteAny) {
    const lastChunk = chunks[chunks.length - 1]
    if (lastChunk === ',\n') {
      chunks[chunks.length - 1] = '\n'
    }
  }

  chunks.push(indent, ')')
}

export const serializeGlyphsFileToBlob = (
  fontData: FontData,
  projectMetadata: Record<string, unknown> | null,
  glyphsDocument?: GlyphsDocument | null,
  formatVersionOverride?: GlyphsFormatVersion
) => {
  const sourceDocument =
    glyphsDocument && typeof glyphsDocument === 'object'
      ? glyphsDocument
      : createBaseGlyphsDocument(fontData, projectMetadata, {
          formatVersion: formatVersionOverride ?? 2,
        })
  const baseDocument = { ...(sourceDocument as Record<string, unknown>) }
  if (formatVersionOverride === 3) {
    baseDocument['.formatVersion'] = 3
  } else if (formatVersionOverride === 2) {
    delete baseDocument['.formatVersion']
  }

  const formatVersion =
    formatVersionOverride ?? detectGlyphsFormatVersion(baseDocument)
  const chunks: string[] = []

  const entries = Object.entries(
    baseDocument as Record<string, unknown>
  ).filter(([, entryValue]) => entryValue !== undefined)

  chunks.push('{\n')
  entries.forEach(([key, entryValue], index) => {
    chunks.push('  ', quoteString(key), ' = ')
    if (key === 'glyphs') {
      const rawGlyphs = Array.isArray(entryValue)
        ? (entryValue as Array<Record<string, unknown>>)
        : []
      serializeGlyphsArrayToChunks(
        rawGlyphs,
        fontData,
        chunks,
        1,
        formatVersion,
        projectMetadata
      )
    } else {
      serializeOpenStepValueToChunks(entryValue, chunks, 1)
    }
    chunks.push(index === entries.length - 1 ? ';\n' : ';\n')
  })
  chunks.push('}')
  chunks.push('\n')
  return new Blob(chunks, { type: 'text/plain;charset=utf-8' })
}

export interface GlyphsBatchSerializeResult {
  blob: Blob
  totalGlyphs: number
  warnings: GlyphsExportWarning[]
}

export const serializeGlyphsFileFromGlyphBatchesToBlob = async (input: {
  baseFontData: FontData
  projectMetadata: Record<string, unknown> | null
  glyphBatches: AsyncIterable<GlyphData[]>
  options: GlyphsDocumentOptions
}): Promise<GlyphsBatchSerializeResult> => {
  const { formatVersion } = input.options
  const baseDocument = createBaseGlyphsDocument(
    input.baseFontData,
    input.projectMetadata,
    input.options
  ) as Record<string, unknown>
  const context = makeGlyphsRecordContext(
    input.baseFontData,
    input.projectMetadata,
    input.options
  )
  const entries = Object.entries(baseDocument).filter(
    ([, entryValue]) => entryValue !== undefined
  )
  const chunks: string[] = ['{\n']
  const warnings: GlyphsExportWarning[] = []
  let totalGlyphs = 0

  for (const [key, entryValue] of entries) {
    chunks.push('  ', quoteString(key), ' = ')
    if (key === 'glyphs') {
      chunks.push('(\n')
      let wroteAnyGlyph = false
      for await (const glyphBatch of input.glyphBatches) {
        for (const glyph of glyphBatch) {
          chunks.push('    ')
          serializeOpenStepValueToChunks(
            createGlyphsRecordFromFontDataGlyph(
              undefined,
              glyph,
              formatVersion,
              context
            ),
            chunks,
            2
          )
          chunks.push(',\n')
          warnings.push(...getGlyphExportWarnings(glyph, formatVersion))
          totalGlyphs += 1
          wroteAnyGlyph = true
        }
      }
      if (wroteAnyGlyph && chunks[chunks.length - 1] === ',\n') {
        chunks[chunks.length - 1] = '\n'
      }
      chunks.push('  )')
    } else {
      serializeOpenStepValueToChunks(entryValue, chunks, 1)
    }
    chunks.push(';\n')
  }

  chunks.push('}\n')
  return {
    blob: new Blob(chunks, { type: 'text/plain;charset=utf-8' }),
    totalGlyphs,
    warnings,
  }
}
