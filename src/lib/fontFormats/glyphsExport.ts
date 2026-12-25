import {
  getGlyphsFileVersion,
  type GlyphsDocument,
  type OpenStepValue,
} from '@/lib/fontFormats/glyphsDocument'
import {
  serializeOpenStepValue,
  writeOpenStepKey,
  writeOpenStepValue,
} from '@/lib/fontFormats/openstepWriter'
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
  type ComponentMatrix,
} from '@/domain/componentTransform'
import {
  getNodeSegmentType,
  getNodeType,
  isOffCurveNode,
} from '@/domain/glyphGeometry'
import {
  isUnedited,
  markWritten,
  restoreKept,
  type Kept,
} from '@/lib/fontFormats/glyphsKept'
import { writeHints } from '@/lib/fontFormats/glyphsHints'
import { placeNode, serializeG3Node } from '@/lib/fontFormats/glyphsNodes'
import { writeComponentPlace } from '@/lib/fontFormats/glyphsComponentPlace'
import {
  parsePoint,
  readGlyphsComponentMatrix,
  readGlyphsPath,
} from '@/lib/fontFormats/glyphsImport'
import {
  orderShapes,
  type GlyphsLayerSource,
} from '@/lib/fontFormats/glyphsShapes'
import type {
  FontData,
  GlyphComponentRef,
  GlyphData,
  GlyphGuideline,
  GlyphImage,
  GlyphLayerData,
  GlyphLayerContent,
  GlyphSourceData,
  PathData,
  PathNode,
} from '@/domain'
import { nearestGlyphsLabelColorIndex } from '@/lib/color/kumikoColor'
import {
  getGlyphUnicodes,
  getPrimaryGlyphUnicode,
} from '@/lib/glyph/glyphUnicode'

type Raw = Record<string, unknown>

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

const getG2NodeKeyword = (node: PathNode) => {
  const segmentType = getNodeSegmentType(node)
  return segmentType === 'quadratic'
    ? 'QCURVE'
    : segmentType === 'cubic'
      ? 'CURVE'
      : 'LINE'
}

const serializeGlyphNode = (node: PathNode) => {
  const coords = placeNode(node).join(' ')
  const extra = sourceGlyphsNodeExtraTokens(node.sourceData)
  const extraText = extra.length > 0 ? ` ${extra.join(' ')}` : ''

  if (isOffCurveNode(node)) {
    return `${coords} OFFCURVE${extraText}`
  }

  const keyword = getG2NodeKeyword(node)
  const smooth = getNodeType(node) === 'smooth' ? ' SMOOTH' : ''
  return `${coords} ${keyword}${smooth}${extraText}`
}

const serializePath = (
  path: PathData,
  serializeNode: (node: PathNode) => unknown
): Raw => ({
  ...sourceGlyphsFields(path.sourceData),
  ...(path.identifier ? { identifier: path.identifier } : {}),
  ...(path.name ? { name: path.name } : {}),
  ...(hasRecordEntries(path.customData) ? { userData: path.customData } : {}),
  closed: path.closed ? 1 : 0,
  nodes: path.nodes.map(serializeNode),
})

const formatPointTuple = (x: number, y: number) =>
  `{${Math.round(x)}, ${Math.round(y)}}`

const serializeComponentG2 = (component: GlyphComponentRef): Raw => {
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
}

const serializeLayerAnchors = (layer: GlyphLayerContent) =>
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

// A Glyphs 3 source declares `.formatVersion = 3`; .glyphspackage is always G3.
export const detectGlyphsFormatVersion = (
  document: Record<string, unknown> | null | undefined
): GlyphsFormatVersion =>
  document && Number(document['.formatVersion']) >= 3 ? 3 : 2

const isSameTurn = (left: ComponentMatrix, right: ComponentMatrix) =>
  (['a', 'b', 'c', 'd'] as const).every(
    (key) => Math.abs(left[key] - right[key]) < 1e-6
  )

const serializeComponentG3 = (component: GlyphComponentRef): Raw => {
  const matrix = getComponentMatrix(component)
  const [x, y] = [Math.round(matrix.e), Math.round(matrix.f)]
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
    ...(x !== 0 || y !== 0 ? { pos: [x, y] } : {}),
    ...writeComponentPlace(matrix),
  }
}

// The values before they are rounded, by which edits are told.
export const listExactOfPath = (path: PathData, written: Raw): Raw => ({
  ...written,
  nodes: [written.nodes, path.nodes.map(({ x, y }) => [x, y])],
})

export const listExactOfComponent = (
  component: GlyphComponentRef,
  written: Raw
): Raw => {
  const { e, f } = getComponentMatrix(component)
  return { ...written, place: [e, f] }
}

export const listExactOfContent = (
  { anchors, metrics }: GlyphLayerContent,
  written: Raw
): Raw => ({
  ...written,
  width: metrics.width,
  anchors: written.anchors && [
    written.anchors,
    anchors.map(({ x, y }) => [x, y]),
  ],
})

const readLayerSource = (
  layer: Pick<GlyphLayerData, 'sourceData'>
): GlyphsLayerSource =>
  asRecord(asRecord(layer.sourceData).glyphs) as GlyphsLayerSource

const readKept = (item: { sourceData?: GlyphSourceData }) =>
  asRecord(asRecord(item.sourceData).glyphs).kept as Kept | undefined

// Curves of two kinds in one layer were made into one kind when it was read, so
// a contour that goes back as it was can have other nodes.
const nodesAsWritten = (path: PathData, raw: Raw): PathData =>
  (raw.nodes as unknown[]).length === path.nodes.length
    ? path
    : readGlyphsPath(raw, 0)

// Everything that is drawn in a layer. What was not edited is written as it
// stood in the file.
const serializeLayerShapes = (
  layer: GlyphLayerContent,
  formatVersion: GlyphsFormatVersion,
  isSameVersion: boolean
) => {
  const isG3 = formatVersion >= 3
  const writePath = (path: PathData) => {
    const raw = serializePath(path, isG3 ? serializeG3Node : serializeGlyphNode)
    const kept = isSameVersion && readKept(path)
    if (kept) restoreKept(raw, kept, listExactOfPath(path, raw))
    return raw
  }
  const writeComponent = (component: GlyphComponentRef) => {
    const raw = isG3
      ? serializeComponentG3(component)
      : serializeComponentG2(component)
    const whole = readKept(component)?.whole
    if (!isSameVersion || !whole) return raw
    const was = whole.was as Raw
    if (isUnedited(whole, listExactOfComponent(component, raw))) return was
    // What was only moved or renamed is still turned in the words of the file.
    const matrix = getComponentMatrix(component)
    const wasMatrix = readGlyphsComponentMatrix(was)
    const isInPlace = wasMatrix.e === matrix.e && wasMatrix.f === matrix.f
    const isTurned = !isSameTurn(wasMatrix, matrix)
    if (was.transform || !isG3) {
      return isInPlace && !isTurned && !isG3
        ? { ...raw, transform: was.transform }
        : raw
    }
    const { scale, angle, slant } = was
    return {
      ...raw,
      ...(isInPlace && { pos: was.pos }),
      ...(!isTurned && { scale, angle, slant }),
    }
  }
  if (!isG3) {
    const paths = layer.paths.map(writePath)
    const nodes = layer.paths.map((path, index) =>
      nodesAsWritten(path, paths[index])
    )
    return {
      paths,
      components: layer.componentRefs.map(writeComponent),
      hints: writeHints(layer, new Map(nodes.entries()), 2),
    }
  }
  const shapes = orderShapes(
    readLayerSource(layer).shapeOrder,
    layer.paths,
    layer.componentRefs,
    writePath,
    writeComponent
  )
  return {
    shapes: shapes.map(({ raw }) => raw),
    hints: writeHints(
      layer,
      new Map(
        shapes.flatMap(({ path, raw }, index) =>
          path ? [[index, nodesAsWritten(path, raw)]] : []
        )
      ),
      3
    ),
  }
}

const serializeLayerAnchorsG3 = (layer: GlyphLayerContent) =>
  layer.anchors.map((anchor) => ({
    ...sourceGlyphsFields(anchor.sourceData),
    name: anchor.name,
    ...(anchor.identifier ? { identifier: anchor.identifier } : {}),
    ...(hasRecordEntries(anchor.customData)
      ? { userData: anchor.customData }
      : {}),
    pos: [Math.round(anchor.x), Math.round(anchor.y)],
  }))

const serializeGuidesG3 = (guidelines: GlyphGuideline[]) =>
  guidelines.map((guide) => ({
    ...sourceGlyphsFields(guide.sourceData),
    pos: [roundGuide(guide.x), roundGuide(guide.y)],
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

// One that did not change is written with the place that it had in the file.
const restoreAnchors = (
  target: Raw,
  { anchors, sourceData }: GlyphLayerContent
) => {
  const was = readKept({ sourceData })?.anchors?.was
  if (!Array.isArray(was) || !Array.isArray(target.anchors)) return
  target.anchors = target.anchors.map((written: Raw, index) => {
    const { name, x, y } = anchors[index]
    const old = was.map(asRecord).find((item) => {
      const place = parsePoint(item.pos ?? item.position)
      return item.name === name && place?.x === x && place.y === y
    })
    if (!old) return written
    return 'pos' in written
      ? { ...written, pos: old.pos }
      : { ...written, position: old.position }
  })
}

const restoreContent = (target: Raw, content: GlyphLayerContent) => {
  const { kept } = readLayerSource(content)
  if (!kept) return
  const exact = listExactOfContent(content, target)
  restoreAnchors(target, content)
  restoreKept(target, kept, exact)
}

const serializeGlyphsBackground = (
  content: GlyphLayerContent,
  formatVersion: GlyphsFormatVersion,
  isSameVersion: boolean
): Record<string, unknown> => {
  const { shapes, paths, components, hints }: Raw = serializeLayerShapes(
    content,
    formatVersion,
    isSameVersion
  )
  const fields = {
    ...sourceGlyphsFields(content.sourceData),
    width: Math.round(content.metrics.width),
    shapes,
    paths,
    components,
    hints,
    ...(formatVersion >= 3
      ? {
          anchors: serializeLayerAnchorsG3(content),
          guides: serializeGuidesG3(content.guidelines),
        }
      : {
          anchors: serializeLayerAnchors(content),
          guideLines: serializeGuides(content.guidelines),
        }),
  }
  const background: Raw = Object.fromEntries(
    Object.entries(fields).filter(
      ([, value]) => value && !(Array.isArray(value) && value.length === 0)
    )
  )
  if (isSameVersion) restoreContent(background, content)
  return background
}

export const applyLayerEdits = (
  targetLayer: Record<string, unknown>,
  layer: GlyphLayerData,
  formatVersion: GlyphsFormatVersion = 2,
  context?: GlyphsRecordContext
) => {
  const setOrDelete = (key: string, value: unknown) => {
    const isEmpty = Array.isArray(value) && value.length === 0
    if (value && !isEmpty) targetLayer[key] = value
    else delete targetLayer[key]
  }
  Object.assign(targetLayer, sourceGlyphsFields(layer.sourceData))
  targetLayer.layerId = layer.id
  const masterId = layer.associatedMasterId ?? layer.id
  setOrDelete('associatedMasterId', masterId !== layer.id && masterId)
  setOrDelete('name', layer.name)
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
      formatVersion,
      context?.isSameVersion ?? false
    )
  } else {
    delete targetLayer.background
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
  // Without a name of its own a layer is called by its id here.
  const isSpecial = Boolean(layer.braceLocation || layer.bracketAxisRules)
  if (targetLayer.name === layer.id && !isSpecial) delete targetLayer.name

  const isSameVersion = context?.isSameVersion ?? false
  const shapes = serializeLayerShapes(layer, formatVersion, isSameVersion)
  const isG3 = formatVersion >= 3
  // Without the keys of the other version, which the source layer may have.
  for (const key of ['shapes', 'paths', 'components', 'hints'] as const) {
    setOrDelete(key, (shapes as Raw)[key])
  }
  setOrDelete(
    'anchors',
    isG3 ? serializeLayerAnchorsG3(layer) : serializeLayerAnchors(layer)
  )
  setOrDelete('guides', isG3 && serializeGuidesG3(layer.guidelines))
  setOrDelete('guideLines', !isG3 && serializeGuides(layer.guidelines))
  if (isSameVersion) restoreContent(targetLayer, layer)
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
  const document: GlyphsDocument = {
    ...sameVersionFields,
    '.formatVersion':
      formatVersion === 3
        ? Math.max(3, getGlyphsFileVersion(source?.fields))
        : undefined,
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
  const marks = source?.formatVersion === formatVersion ? source.marks : null
  for (const [key, mark] of Object.entries(marks ?? {})) {
    if (markWritten(document[key]) !== mark) continue
    document[key] =
      key === 'fontMaster'
        ? (metadata.fontMasters as GlyphsDocument['fontMaster'])
        : (source!.fields[key] as OpenStepValue | undefined)
  }
  return document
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
  // Written in the version that the project was read from.
  isSameVersion: boolean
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
    isSameVersion: source?.formatVersion === formatVersion,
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
  if (formatVersion === 2) return unicodes.join(',')
  const codes = unicodes.map((unicode) => Number.parseInt(unicode, 16))
  return codes.length === 1 ? codes[0] : codes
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
    export: glyph.export === false ? 0 : undefined,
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
  if (context?.isSameVersion) restoreKept(patchedGlyph, readKept(glyph))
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

// One text for each glyph: a Blob of millions of pieces takes gigabytes.
const pushGlyph = (record: Raw, chunks: string[], fileVersion: number) => {
  chunks.push(serializeOpenStepValue(record, fileVersion), ',\n')
}

// Glyphs 4 leaves the comma after the last entry.
const endList = (chunks: string[], fileVersion: number) => {
  if (fileVersion < 4 && chunks[chunks.length - 1] === ',\n') {
    chunks[chunks.length - 1] = '\n'
  }
  chunks.push(')')
}

const serializeGlyphsArrayToChunks = (
  rawGlyphs: Array<Record<string, unknown>>,
  fontData: FontData,
  chunks: string[],
  formatVersion: GlyphsFormatVersion,
  fileVersion: number,
  projectMetadata: Record<string, unknown> | null
) => {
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

    pushGlyph(valueToWrite, chunks, fileVersion)
    if (matchedId) {
      seenGlyphIds.add(matchedId)
    }
  }

  for (const glyph of glyphValues) {
    if (seenGlyphIds.has(glyph.id)) {
      continue
    }

    pushGlyph(
      createGlyphsRecordFromFontDataGlyph(
        undefined,
        glyph,
        formatVersion,
        context
      ),
      chunks,
      fileVersion
    )
  }

  endList(chunks, fileVersion)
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
  const fileVersion = getGlyphsFileVersion(baseDocument)
  const chunks: string[] = ['{\n']
  for (const key of Object.keys(baseDocument).sort()) {
    const value = baseDocument[key]
    if (value === undefined) continue
    writeOpenStepKey(key, chunks, fileVersion)
    if (key === 'glyphs') {
      serializeGlyphsArrayToChunks(
        Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [],
        fontData,
        chunks,
        formatVersion,
        fileVersion,
        projectMetadata
      )
    } else {
      writeOpenStepValue(value, chunks, fileVersion)
    }
    chunks.push(';\n')
  }
  chunks.push('}\n')
  return new Blob(chunks, { type: 'text/plain;charset=utf-8' })
}

export interface GlyphsBatchSerializeResult {
  blob: Blob
  // 4 for a project from a file of Glyphs 4.
  fileVersion: number
  totalGlyphs: number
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
  const fileVersion = getGlyphsFileVersion(baseDocument)
  const chunks: string[] = ['{\n']
  let totalGlyphs = 0

  for (const key of Object.keys(baseDocument).sort()) {
    if (baseDocument[key] === undefined) continue
    writeOpenStepKey(key, chunks, fileVersion)
    if (key === 'glyphs') {
      chunks.push('(\n')
      for await (const glyphBatch of input.glyphBatches) {
        for (const glyph of glyphBatch) {
          pushGlyph(
            createGlyphsRecordFromFontDataGlyph(
              undefined,
              glyph,
              formatVersion,
              context
            ),
            chunks,
            fileVersion
          )
          totalGlyphs += 1
        }
      }
      endList(chunks, fileVersion)
    } else {
      writeOpenStepValue(baseDocument[key], chunks, fileVersion)
    }
    chunks.push(';\n')
  }

  chunks.push('}\n')
  return {
    blob: new Blob(chunks, { type: 'text/plain;charset=utf-8' }),
    fileVersion,
    totalGlyphs,
  }
}
