import type { KumikoProjectRecord } from '@/lib/project/kumikoProjectTypes'
import { listMasterIdsNear } from '@/font/glyphInterpolation'
import {
  hasKerningForOrientation,
  getMasterKerningPairs,
  orientedKerning,
  type KerningOrientation,
} from '@/lib/kerning/resolveKerning'
import {
  createKerningInterpolation,
  interpolateKerningPairsAtLocation,
} from '@/lib/kerning/interpolateKerning'
import {
  addAlternatesToGroups,
  addAlternatesToPairs,
} from '@/lib/kerning/alternateKerning'
import {
  exportGlyphListAsBinary,
  type BinaryFontExportFormat,
} from '@/lib/fontFormats/fontBinaryFormat'
import {
  copyStyleClasses,
  getExportStyleName,
  getPostScriptStyleName,
  getWeightClassByName,
  getWeightName,
  isRegularName,
  type ExportStyle,
} from '@/lib/fontFormats/fontInfoTables'
import { isSetVertically } from '@/lib/fontFormats/verticalMetrics'
import { buildVariableFontWithFontTools } from '@/lib/fontFormats/variableFontExportWorkerClient'
import {
  serializeDesignspace,
  type DesignspaceAxisLabelOut,
} from '@/lib/fontFormats/designspace'
import {
  listVariableFontParts,
  type VariableFontPart,
} from '@/lib/fontFormats/variableFontParts'
import {
  listBracketAlternates,
  type BracketAlternate,
} from '@/lib/fontFormats/bracketAlternates'
import {
  getDefaultMasterId,
  getOrderedGlyphLayers,
  locationKey,
  locationsMatch,
  toDesignAxes,
  toUserValue,
  withMapEnds,
  withFirstMasterLayer,
} from '@/font/designspaceLocation'
import {
  listKumikoGlyphMetadataForProject,
  loadKumikoGlyphRecords,
  loadKumikoProjectRecord,
  makeKumikoGlyphKey,
} from '@/lib/project/kumikoProjectPersistence'
import {
  kumikoGlyphRecordToGlyphData,
  kumikoRecordsToFontData,
} from '@/lib/project/kumikoFontDataAdapter'
import {
  bakeStaticInstanceGlyphs,
  formatStaticInstanceBakeError,
  type StaticInstanceBakeProblem,
} from '@/font/staticInstance'
import {
  compileManagedFontFeatures,
  needsOpenTypeFeatureCompilationForBinaryExport,
} from '@/lib/openTypeFeatures'
import { yieldToPage } from '@/lib/yieldToPage'
import { uniteGlyphs } from '@/lib/overlaps/uniteGlyphs'
import { getGlyphUnicodeChar } from '@/lib/glyph/glyphUnicode'
import { checkGlyphInterpolationCompatibility } from '@/font/glyphCompatibility'
import { activeLayer } from '@/domain/glyphLayer'
import type {
  FontAxes,
  FontAxis,
  FontData,
  FontExportInstance,
  FontSource,
  GlyphData,
  GlyphLayerData,
} from '@/domain'

const BINARY_EXPORT_GLYPH_BATCH_SIZE = 256
const POST_SCRIPT_SAFE_NAME_MAX_LENGTH = 60

const getCanonicalBinaryExportGlyphIds = async (
  projectId: string,
  glyphOrder: string[]
) => {
  const metadataRecords = await listKumikoGlyphMetadataForProject(projectId)
  const metadataByGlyphId = new Map(
    metadataRecords.map((record) => [record.glyphId, record])
  )
  const orderedGlyphIds = new Set<string>()
  const appendGlyphId = (glyphId: string) => {
    if (metadataByGlyphId.has(glyphId)) {
      orderedGlyphIds.add(glyphId)
    }
  }

  appendGlyphId('.notdef')
  glyphOrder.forEach(appendGlyphId)
  metadataRecords.forEach((record) => appendGlyphId(record.glyphId))

  return [...orderedGlyphIds]
}

const loadCanonicalGlyphs = async (
  projectId: string,
  glyphIds: string[],
  batchSize = BINARY_EXPORT_GLYPH_BATCH_SIZE
) => {
  const glyphs: GlyphData[] = []
  for (let index = 0; index < glyphIds.length; index += batchSize) {
    const batchGlyphIds = glyphIds.slice(index, index + batchSize)
    const records = await loadKumikoGlyphRecords(
      batchGlyphIds.map((glyphId) => makeKumikoGlyphKey(projectId, glyphId))
    )
    const recordsByGlyphId = new Map(
      records.map((record) => [record.glyphId, record])
    )
    glyphs.push(
      ...batchGlyphIds
        .map((glyphId) => recordsByGlyphId.get(glyphId))
        .filter((record): record is NonNullable<typeof record> =>
          Boolean(record)
        )
        .map(kumikoGlyphRecordToGlyphData)
    )
  }
  return glyphs
}

interface FeatureExportOptions {
  // For features that do not compile. Kerning of the project is kept.
  withoutFeatures?: boolean
}

export interface StaticExportOptions extends FeatureExportOptions {
  // Null while the file is written, which cannot be counted.
  onProgress?: (progress: { completed: number; total: number } | null) => void
  // Names of glyphs whose overlaps had to stay.
  onOverlapsKept?: (names: string[]) => void
}

// Overlaps stay in the masters of a variable font: they move with the axes, and
// its CFF2 outlines have no mark for them.
const exportStaticFont = async (
  input: Parameters<typeof exportGlyphListAsBinary>[0],
  { onProgress, onOverlapsKept }: StaticExportOptions
) => {
  const outlines = await uniteGlyphs(
    input.glyphs,
    {
      unitsPerEm: input.fontData.unitsPerEm ?? 1000,
      hasTrueTypeOutlines: input.format === 'ttf',
    },
    onProgress
  )
  onProgress?.(null)
  await yieldToPage()
  if (outlines.overlappingIds.size > 0) {
    onOverlapsKept?.(
      input.glyphs
        .filter(({ id }) => outlines.overlappingIds.has(id))
        .map((glyph) => getGlyphUnicodeChar(glyph) || glyph.name || glyph.id)
    )
  }
  return exportGlyphListAsBinary({ ...input, outlines })
}

const loadExportFontData = (
  project: KumikoProjectRecord,
  { withoutFeatures }: FeatureExportOptions
) => {
  const fontData = kumikoRecordsToFontData(project, [], { metadataOnly: true })
  return withoutFeatures
    ? { ...fontData, openTypeFeatures: undefined }
    : fontData
}

const getWeightAtLocation = (
  axes: FontAxes | undefined,
  location: Record<string, number>
) => {
  const axis = axes?.axes.find(({ tag }) => tag === 'wght')
  const weight =
    axis &&
    (axis.name in location
      ? toUserValue(axis, location[axis.name])
      : axis.defaultValue)
  // Some fonts measure this axis in units of their own.
  return weight && weight >= 100 && weight <= 1000
    ? Math.round(weight)
    : undefined
}

const getInstanceStyle = (
  { axes }: Pick<FontData, 'axes'>,
  instance: FontExportInstance
): ExportStyle => {
  const styleName = instance.styleName || instance.name
  return {
    familyName: instance.familyName,
    styleName,
    weightClass:
      instance.weightClass ??
      getWeightClassByName(styleName) ??
      getWeightAtLocation(axes, instance.location),
    widthClass: instance.widthClass,
    italicAngle: instance.italicAngle,
    isBold: instance.isBold,
    isItalic: instance.isItalic,
  }
}

const STYLE_WORD =
  /^(?:(?:extra|ultra|semi|demi|thin|light|normal|regular|medium|bold|black|heavy|condensed|narrow|expanded|extended|italic|oblique)+|w[1-9]|標準體?|标准体?|粗體|粗体)$/i

const getSourceStyle = (
  { axes, fontInfo }: Pick<FontData, 'axes' | 'fontInfo'>,
  source: FontSource
): ExportStyle => {
  const { familyName = '', localizedNames, customData } = fontInfo ?? {}
  if (localizedNames?.preferredSubfamily ?? localizedNames?.fontSubfamily) {
    return {}
  }
  const words = (
    source.name.startsWith(familyName)
      ? source.name.slice(familyName.length)
      : source.name
  )
    .split(/[\s._-]+/)
    .filter(Boolean)
  // "NotoSansTC-Light" has a style at the end; "Default" and "Master 1" do not.
  const name = words
    .slice(words.findLastIndex((word) => !STYLE_WORD.test(word)) + 1)
    .join(' ')
  const weightClass =
    (customData?.openTypeOS2WeightClass as number | undefined) ??
    getWeightClassByName(name) ??
    getWeightAtLocation(axes, source.location) ??
    name.split(' ').map(getWeightClassByName).find(Boolean)
  return {
    styleName: name || (weightClass && getWeightName(weightClass)) || undefined,
    weightClass,
  }
}

const getDefaultStyle = (
  fontData: Pick<FontData, 'axes' | 'exportInstances' | 'fontInfo' | 'sources'>
): ExportStyle => {
  const axes = fontData.axes?.axes ?? []
  const isAtDefault = ({ location }: { location: Record<string, number> }) =>
    locationsMatch(location, {}, axes)
  const instance =
    axes.length > 0 && fontData.exportInstances?.find(isAtDefault)
  if (instance) return getInstanceStyle(fontData, instance)
  const source = Object.values(fontData.sources ?? {}).find(isAtDefault)
  return source ? getSourceStyle(fontData, source) : {}
}

export const exportCanonicalProjectAsBinary = async (
  input: {
    projectId: string
    format: BinaryFontExportFormat
    batchSize?: number
  } & StaticExportOptions
) => {
  const project = await loadKumikoProjectRecord(input.projectId)
  if (!project) {
    throw new Error('找不到 Kumiko 專案')
  }

  const glyphIds = await getCanonicalBinaryExportGlyphIds(
    input.projectId,
    project.glyphOrder
  )
  const glyphs = await loadCanonicalGlyphs(
    input.projectId,
    glyphIds,
    input.batchSize
  )

  const fontData = loadExportFontData(project, input)
  const defaultMasterId = getDefaultMasterId(fontData, glyphs)

  return exportStaticFont(
    {
      ...getDefaultStyle(fontData),
      fontData: {
        ...fontData,
        kerningPairs: getMasterKerningPairs(fontData, defaultMasterId),
        verticalKerningPairs: getMasterKerningPairs(
          fontData,
          defaultMasterId,
          'vertical'
        ),
      },
      glyphs: glyphs.map((glyph) =>
        withFirstMasterLayer(glyph, [defaultMasterId])
      ),
      format: input.format,
    },
    input
  )
}

export const exportCanonicalProjectInstanceAsBinary = async (
  input: {
    projectId: string
    format: BinaryFontExportFormat
    instanceId: string
    batchSize?: number
  } & StaticExportOptions
) => {
  const project = await loadKumikoProjectRecord(input.projectId)
  if (!project) {
    throw new Error('找不到 Kumiko 專案')
  }

  const instance = project.exportInstances?.find(
    (item) => item.id === input.instanceId
  )
  if (!instance) {
    throw new Error('找不到指定的 export instance')
  }

  const glyphIds = await getCanonicalBinaryExportGlyphIds(
    input.projectId,
    project.glyphOrder
  )
  const glyphs = await loadCanonicalGlyphs(
    input.projectId,
    glyphIds,
    input.batchSize
  )
  const fontData = loadExportFontData(project, input)
  const baked = bakeStaticInstanceGlyphs({
    fontData,
    glyphs,
    instance,
  })

  if (baked.errors.length > 0) {
    throw new Error(formatStaticInstanceBakeError(instance, baked.errors))
  }

  return exportStaticFont(
    {
      fontData: {
        ...fontData,
        // Static instances kern with values interpolated at their location, not
        // the default master's canonical pairs. Vertical kerning interpolates
        // through the same model, and only when the project has any.
        kerningPairs: interpolateKerningPairsAtLocation(
          fontData,
          instance.location
        ),
        verticalKerningPairs: hasKerningForOrientation(fontData, 'vertical')
          ? interpolateKerningPairsAtLocation(
              fontData,
              instance.location,
              'vertical'
            )
          : undefined,
      },
      glyphs: baked.glyphs,
      format: input.format,
      ...getInstanceStyle(fontData, instance),
    },
    input
  )
}

const blobToArrayBuffer = (blob: Blob) => blob.arrayBuffer()

// varLib wants a map that begins and ends with the axis.
const fitMapToAxis = (axis: FontAxis): FontAxis =>
  axis.values?.length
    ? axis
    : {
        ...axis,
        mapping: withMapEnds(axis).mapping?.filter(
          ([user]) => user >= axis.minValue && user <= axis.maxValue
        ),
      }

const getVariableBuildAxes = (axes: FontAxes | undefined) =>
  axes && { ...axes, axes: axes.axes.map(fitMapToAxis) }

interface VariableMasterSource {
  id: string
  name: string
  location: Record<string, number>
}

const normalizePostScriptSafeNamePart = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

const trimPostScriptSafeNamePart = (value: string) =>
  value.slice(0, POST_SCRIPT_SAFE_NAME_MAX_LENGTH).replace(/-+$/g, '')

const makePostScriptSafeNamePart = (value: string, fallback: string) => {
  const fallbackName = normalizePostScriptSafeNamePart(fallback) || 'KumikoName'
  return (
    trimPostScriptSafeNamePart(normalizePostScriptSafeNamePart(value)) ||
    trimPostScriptSafeNamePart(fallbackName)
  )
}

const makeUniquePostScriptSafeNamePart = (
  value: string,
  fallback: string,
  usedNames: Set<string>
) => {
  const base = makePostScriptSafeNamePart(value, fallback)
  let candidate = base
  let suffix = 2
  while (usedNames.has(candidate)) {
    const suffixText = `-${suffix}`
    const baseWithRoom =
      trimPostScriptSafeNamePart(
        base.slice(0, POST_SCRIPT_SAFE_NAME_MAX_LENGTH - suffixText.length)
      ) || makePostScriptSafeNamePart(fallback, 'KumikoName')
    candidate = `${baseWithRoom}${suffixText}`
    suffix += 1
  }
  usedNames.add(candidate)
  return candidate
}

export const makeVariableBuildMasterNames = (
  familyName: string,
  sources: Array<{ name: string }>
) => {
  const safeFamilyName = makePostScriptSafeNamePart(
    familyName,
    'KumikoVariable'
  )
  const usedStyleNames = new Set<string>()
  return sources.map((source, index) => ({
    familyName: safeFamilyName,
    styleName: makeUniquePostScriptSafeNamePart(
      source.name,
      `Master-${index + 1}`,
      usedStyleNames
    ),
  }))
}

// Glyphs custom-parameter names for fine-tuning STAT generation, honored via an
// instance's customData when present.
const STAT_ENTRY_PARAM = 'Style Name as STAT entry'
const STAT_ELIDABLE_PARAM = 'Elidable STAT Axis Value Name'
const STAT_LOCATION_TOLERANCE = 1e-6

const readInstanceStatTag = (
  instance: FontExportInstance,
  key: string
): string | undefined => {
  const value = instance.customData?.[key]
  return typeof value === 'string' ? value : undefined
}

// "Extra" and the like belong to the word after them.
const splitStyleName = (name: string): string[] =>
  name
    .trim()
    .replace(/\s+/g, ' ')
    .match(/(?:(?:extra|ultra|semi|demi) )?\S+/gi) ?? []

const isPlainName = (name: string) =>
  isRegularName(name) || /^normal$/i.test(name)

// "Light" and "Light Condensed" are "Regular" and "Condensed" as widths.
const nameAxisValues = (styleNames: string[], axis: FontAxis) => {
  const words = styleNames.map(splitStyleName)
  const isOfOtherAxis = (word: string) =>
    words.every((others) => others.includes(word)) &&
    (axis.tag !== 'wght' ||
      isPlainName(word) ||
      getWeightClassByName(word) === undefined)
  return words.map(
    (own) => own.filter((word) => !isOfOtherAxis(word)).join(' ') || 'Regular'
  )
}

const listTellingWords = (names: string[]) =>
  names
    .flatMap(splitStyleName)
    .map((word) => word.toLowerCase())
    .filter((word) => !isPlainName(word) && !/^(italic|oblique)$/i.test(word))
    .sort()
    .join(' ')

// As in Glyphs, an instance names the value of the only axis on which it is not
// at the default. Its custom parameters can say otherwise.
export const deriveStatAxisLabels = (
  axes: FontAxis[],
  instances: FontExportInstance[]
): Record<string, DesignspaceAxisLabelOut[]> => {
  const result: Record<string, DesignspaceAxisLabelOut[]> = {}
  // Labels are for the user, unlike locations.
  const axisValue = (instance: FontExportInstance, axis: FontAxis) =>
    axis.name in instance.location
      ? toUserValue(axis, instance.location[axis.name])
      : axis.defaultValue
  const isDefaultOn = (instance: FontExportInstance, axis: FontAxis) =>
    Math.abs(axisValue(instance, axis) - axis.defaultValue) <=
    STAT_LOCATION_TOLERANCE
  const getStyleName = (instance: FontExportInstance) =>
    instance.styleName || instance.name

  for (const axis of axes) {
    const isTagged = (instance: FontExportInstance) =>
      readInstanceStatTag(instance, STAT_ENTRY_PARAM) === axis.tag
    const untagged = instances.filter(
      (instance) =>
        !isTagged(instance) &&
        axes.every((other) => other === axis || isDefaultOn(instance, other))
    )
    const names = untagged.map(getStyleName)
    const valueNames = axes.length > 1 ? nameAxisValues(names, axis) : names
    const labels = new Map<number, DesignspaceAxisLabelOut>()
    for (const instance of instances) {
      const index = untagged.indexOf(instance)
      const value = axisValue(instance, axis)
      if ((index < 0 && !isTagged(instance)) || labels.has(value)) continue
      const name = index < 0 ? getStyleName(instance) : valueNames[index]
      const isElidable =
        readInstanceStatTag(instance, STAT_ELIDABLE_PARAM) === axis.tag
      labels.set(value, { name, value, elidable: isElidable || undefined })
    }
    if (labels.size > 0) {
      const values = [...labels.values()].sort((a, b) => a.value - b.value)
      // Two of them, such as Normal and Regular, would end up with one name.
      const plain =
        values.find(({ name }) => isRegularName(name)) ??
        values.find(({ name }) => isPlainName(name))
      if (plain && !values.some(({ elidable }) => elidable)) {
        plain.elidable = true
      }
      result[axis.name] = values
    }
  }

  const isNamedByHand = instances.some(
    (instance) =>
      readInstanceStatTag(instance, STAT_ENTRY_PARAM) ||
      readInstanceStatTag(instance, STAT_ELIDABLE_PARAM)
  )
  // Apps join these names, so wrong ones are worse than none.
  const placesSeen = new Set<string>()
  const isMisnamed = (instance: FontExportInstance) => {
    const values = axes.map((axis) => axisValue(instance, axis))
    const place = values.join()
    if (placesSeen.has(place)) return false
    placesSeen.add(place)
    const joined = axes.flatMap(
      (axis, index) =>
        result[axis.name]?.find(({ value }) => value === values[index])?.name ??
        []
    )
    return (
      listTellingWords(joined) !== listTellingWords([getStyleName(instance)])
    )
  }
  return !isNamedByHand && instances.some(isMisnamed) ? {} : result
}

const isLocationValueWithinAxisRange = (
  value: number | undefined,
  axis: FontAxis
) => {
  const locationValue = value ?? axis.defaultValue
  if (!Number.isFinite(locationValue)) {
    return false
  }
  const min = Math.min(axis.minValue, axis.maxValue)
  const max = Math.max(axis.minValue, axis.maxValue)
  return locationValue >= min && locationValue <= max
}

export const getVariableBuildExportInstances = (
  axes: FontAxes | undefined,
  instances: FontExportInstance[] = []
) => {
  const axisEntries = toDesignAxes(axes?.axes ?? [])
  return instances.filter(
    (instance) =>
      instance.export !== false &&
      axisEntries.every((axis) =>
        isLocationValueWithinAxisRange(instance.location[axis.name], axis)
      )
  )
}

const formatBakeProblemPreview = (errors: StaticInstanceBakeProblem[]) => {
  const preview = errors
    .slice(0, 5)
    .map((error) => `${error.glyphName}: ${error.message}`)
    .join('；')
  const suffix = errors.length > 5 ? `；還有 ${errors.length - 5} 個 glyph` : ''
  return `${errors.length} 個 glyph 無法建立 master。${preview}${suffix}`
}

const formatVariableMasterBakeError = (
  source: Pick<VariableMasterSource, 'name'>,
  errors: StaticInstanceBakeProblem[]
) =>
  `無法匯出 Variable OTF：source「${source.name}」${formatBakeProblemPreview(errors)}`

const makeBracketAlternateGlyph = (
  glyph: GlyphData,
  { name, layerByMasterId }: BracketAlternate
): GlyphData => {
  const layers: Record<string, GlyphLayerData> = {}
  for (const [id, layer] of layerByMasterId) {
    if (layer) {
      layers[id] = { ...layer, id, type: 'master', associatedMasterId: id }
    }
  }
  const layerOrder = Object.keys(layers)
  return {
    ...glyph,
    id: name,
    name,
    displayName: name,
    unicodes: [],
    activeLayerId: layerOrder[0],
    layerOrder,
    layers,
  }
}

// Every master gets the same pairs, which is what varLib can merge.
const listMasterKerning = (
  fontData: FontData,
  sources: VariableMasterSource[],
  bracketAlternates: BracketAlternate[]
) => {
  const alternates = new Map<string, string[]>()
  for (const { glyphId, name } of bracketAlternates) {
    alternates.set(glyphId, [...(alternates.get(glyphId) ?? []), name])
  }
  const listPairs = (orientation: KerningOrientation) => {
    const { kerningPairs = [] } = orientedKerning(fontData, orientation)
    const interpolate = createKerningInterpolation(fontData, orientation)
    return sources.map(({ location }) =>
      addAlternatesToPairs(interpolate?.(location) ?? kerningPairs, alternates)
    )
  }
  const horizontal = listPairs('horizontal')
  const vertical = listPairs('vertical')
  const isVarying = [horizontal, vertical].some(([first, ...others]) =>
    others.some((pairs) =>
      pairs.some(
        ({ value }, index) =>
          Math.round(value) !== Math.round(first[index].value)
      )
    )
  )
  return {
    groups: addAlternatesToGroups(fontData.kerningGroups, alternates),
    isVarying,
    hasPairs: [horizontal, vertical].some(([pairs]) => pairs.length > 0),
    pairs: sources.map((_, index) => ({
      kerningPairs: horizontal[index],
      verticalKerningPairs: vertical[index],
    })),
  }
}

const getVariableMasterSources = (
  regularSources: FontSource[],
  glyphs: GlyphData[],
  axes: FontAxis[],
  { contains, place }: Pick<VariableFontPart<FontData>, 'contains' | 'place'>
): VariableMasterSource[] => {
  const masterSources: VariableMasterSource[] = regularSources.map(
    (source) => ({
      id: source.id,
      name: source.name,
      location: source.location,
    })
  )
  const usedLocations = new Set(
    masterSources.map((source) => locationKey(source.location, axes))
  )

  let braceIndex = 1
  for (const glyph of glyphs) {
    for (const layer of getOrderedGlyphLayers(glyph)) {
      if (
        layer.type !== 'brace' ||
        !layer.braceLocation ||
        !contains(layer.braceLocation)
      ) {
        continue
      }
      const location = { ...layer.braceLocation, ...place }
      const key = locationKey(location, axes)
      if (usedLocations.has(key)) {
        continue
      }
      usedLocations.add(key)
      masterSources.push({
        id: `brace-${braceIndex}`,
        name: `Brace ${braceIndex}`,
        location,
      })
      braceIndex += 1
    }
  }

  return masterSources
}

interface BakedMaster {
  fileName: string
  buildNames: { familyName: string; styleName: string }
  glyphs: GlyphData[]
  source: {
    filename: string
    name: string
    styleName: string
    familyName: string
    location: Record<string, number>
  }
}

// varLib requires every master to share each glyph's point/component structure.
// Exact-source masters bypass the interpolation compatibility gate, so check the
// baked masters here and surface a readable error instead of a raw fontTools
// traceback deep inside the varLib merge.
export const findIncompatibleMasterGlyphs = (
  glyphs: GlyphData[],
  bakedMasters: Array<{ glyphs: GlyphData[] }>
): string[] => {
  if (bakedMasters.length < 2) {
    return []
  }
  const incompatible: string[] = []
  glyphs.forEach((glyph, index) => {
    const layers = bakedMasters.map((master) =>
      master.glyphs[index] ? activeLayer(master.glyphs[index]) : undefined
    )
    if (!checkGlyphInterpolationCompatibility(layers).compatible) {
      incompatible.push(glyph.displayName ?? glyph.name ?? glyph.id)
    }
  })
  return incompatible
}

const formatIncompatibleMasterError = (glyphNames: string[]) => {
  const preview = glyphNames.slice(0, 5).join('、')
  const suffix =
    glyphNames.length > 5 ? ` 等 ${glyphNames.length} 個 glyph` : ''
  return `無法匯出 Variable OTF：${glyphNames.length} 個 glyph 各 master 結構不相容（節點/component 數量或順序不一致）：${preview}${suffix}`
}

const listPartLabels = (
  axes: FontAxis[],
  labels: Record<string, DesignspaceAxisLabelOut[]>
) =>
  Object.fromEntries(
    axes.map((axis) => [
      axis.name,
      (labels[axis.name] ?? []).filter(
        ({ value }) => !axis.values?.length || axis.values.includes(value)
      ),
    ])
  )

export interface VariableFontExport {
  // Empty at the default of every discrete axis.
  name: string
  blob: Blob
}

const isItalicValue = (axis: FontAxis, value: number) =>
  axis.tag === 'ital' && value === 1

const describePlace = (
  axes: FontAxis[],
  place: Record<string, number>,
  describe: (axis: FontAxis, value: number) => string
) =>
  axes
    .filter(({ name }) => name in place)
    .flatMap((axis) => {
      const value = toUserValue(axis, place[axis.name])
      return value === axis.defaultValue ? [] : describe(axis, value)
    })
    .join(' ')

const getPartName = (
  axes: FontAxis[],
  labels: Record<string, DesignspaceAxisLabelOut[]>,
  place: Record<string, number>
) =>
  describePlace(axes, place, (axis, value) => {
    const label = labels[axis.name]?.find((item) => item.value === value)
    if (label && !label.elidable) return label.name
    return isItalicValue(axis, value)
      ? 'Italic'
      : `${axis.label || axis.name} ${value}`
  })

// In ASCII, and different for each part.
const getPartTag = (axes: FontAxis[], place: Record<string, number>) =>
  describePlace(axes, place, (axis, value) =>
    isItalicValue(axis, value) ? 'Italic' : axis.tag + value
  )

const toItalicName = (styleName: string) =>
  /(italic|oblique)$/i.test(styleName)
    ? styleName
    : styleName === 'Regular'
      ? 'Italic'
      : `${styleName} Italic`

// Characters that the name loses later do not tell names apart.
const makeUniqueNames = (lost = /[^\p{L}\p{N}.]+/gu) => {
  const toKey = (name: string) => name.toLowerCase().replace(lost, '')
  const used = new Set<string>()
  return (name: string, tag: string) => {
    const unique = used.has(toKey(name)) ? `${name} ${tag}` : name
    used.add(toKey(unique))
    return unique
  }
}

// Without the bracket layers of masters that the glyph does not come from here.
const withBracketsOfPart = (
  glyph: GlyphData,
  fontData: FontData,
  place: Record<string, number>
): GlyphData => {
  const layers = Object.entries(glyph.layers ?? {})
  if (!layers.some(([, { type }]) => type === 'bracket')) {
    return glyph
  }
  const usedIds = new Set(listMasterIdsNear(glyph, fontData, place))
  return {
    ...glyph,
    layers: Object.fromEntries(
      layers.filter(
        ([, { type, associatedMasterId }]) =>
          type !== 'bracket' ||
          !fontData.sources?.[associatedMasterId ?? ''] ||
          usedIds.has(associatedMasterId!)
      )
    ),
  }
}

export const exportCanonicalProjectAsVariableOtfs = async (
  input: {
    projectId: string
    batchSize?: number
  } & FeatureExportOptions
): Promise<{ fonts: VariableFontExport[]; skippedNames: string[] }> => {
  const project = await loadKumikoProjectRecord(input.projectId)
  if (!project) {
    throw new Error('找不到 Kumiko 專案')
  }

  const fontData = loadExportFontData(project, input)
  const axes = fontData.axes?.axes ?? []
  const parts = listVariableFontParts(fontData)
  if (!parts.some(({ isVariable }) => isVariable)) {
    throw new Error(
      parts.some(({ hasDefaultSource }) => hasDefaultSource)
        ? '需要至少一條可變軸與兩個 source 才能匯出 variable OTF。'
        : 'Variable OTF 匯出需要一個位於軸預設值的 default source。'
    )
  }

  const glyphIds = await getCanonicalBinaryExportGlyphIds(
    input.projectId,
    project.glyphOrder
  )
  const glyphs = await loadCanonicalGlyphs(
    input.projectId,
    glyphIds,
    input.batchSize
  )
  const labels = deriveStatAxisLabels(
    axes,
    getVariableBuildExportInstances(fontData.axes, fontData.exportInstances)
  )
  const fonts: VariableFontExport[] = []
  const skippedNames: string[] = []
  const toPartName = makeUniqueNames()
  const toStyleName = makeUniqueNames()
  const toPostScriptStyleName = makeUniqueNames(/[^a-z0-9.]+/g)
  for (const part of parts) {
    const tag = getPartTag(axes, part.place)
    const name = toPartName(getPartName(axes, labels, part.place), tag)
    if (!part.isVariable) {
      skippedNames.push(name)
      continue
    }
    const style = getDefaultStyle(part.fontData)
    const isItalic = axes.some(
      (axis) =>
        axis.name in part.place &&
        isItalicValue(axis, toUserValue(axis, part.place[axis.name]))
    )
    const isNamedByInstance = part.fontData.exportInstances?.some(
      ({ location }) =>
        locationsMatch(location, {}, part.fontData.axes?.axes ?? [])
    )
    const styleName = getExportStyleName(fontData.fontInfo, style)
    const uniqueStyleName = toStyleName(
      isItalic && !isNamedByInstance ? toItalicName(styleName) : styleName,
      tag
    )
    const partStyle: ExportStyle = {
      ...style,
      ...(uniqueStyleName !== styleName && { styleName: uniqueStyleName }),
      isItalic: style.isItalic ?? isItalic,
    }
    const blob = await buildVariableOtf({
      part,
      style: {
        ...partStyle,
        postScriptStyleName: toPostScriptStyleName(
          getPostScriptStyleName(fontData.fontInfo, partStyle),
          tag
        ),
      },
      wholeFontData: fontData,
      glyphs,
      labels,
      title: project.title,
    })
    fonts.push({ name, blob })
  }
  return { fonts, skippedNames }
}

const buildVariableOtf = async ({
  part,
  style,
  wholeFontData,
  glyphs,
  labels,
  title,
}: {
  part: VariableFontPart<FontData>
  style: ExportStyle & { postScriptStyleName: string }
  // Glyphs that are not drawn at this place come from another.
  wholeFontData: FontData
  glyphs: GlyphData[]
  labels: Record<string, DesignspaceAxisLabelOut[]>
  title: string
}): Promise<Blob> => {
  const { fontData } = part
  const axes = fontData.axes?.axes ?? []
  const regularSources = Object.values(fontData.sources ?? {})
  const variableSources = getVariableMasterSources(
    regularSources,
    glyphs,
    axes,
    part
  )
  const masterIds = regularSources.map(({ id }) => id)
  const usedAlternates = new Map<string, BracketAlternate>()
  const exportedGlyphIds = new Set(glyphs.map(({ id }) => id))
  const brackets = glyphs.map((glyph) => ({
    glyph,
    ...listBracketAlternates(
      withBracketsOfPart(glyph, wholeFontData, part.place),
      masterIds,
      {
        axes,
        isGlyph: (name) => exportedGlyphIds.has(name),
        usedAlternates,
        isBuild: true,
      }
    ),
  }))
  const bracketAlternates = brackets.flatMap(({ alternates }) => alternates)
  const glyphsWithAlternates = [
    ...glyphs,
    ...brackets.flatMap(({ glyph, alternates }) =>
      alternates.map((alternate) => makeBracketAlternateGlyph(glyph, alternate))
    ),
  ]
  const masterKerning = listMasterKerning(
    wholeFontData,
    variableSources,
    bracketAlternates
  )
  // Kerning can only vary when the masters have it, and the bracket rules of the
  // merged font would not survive another compile.
  const shouldCompileFeaturesBeforeVariableBuild =
    masterKerning.isVarying ||
    (bracketAlternates.length > 0 &&
      (masterKerning.hasPairs ||
        Boolean(
          fontData.openTypeFeatures &&
          needsOpenTypeFeatureCompilationForBinaryExport(
            fontData.openTypeFeatures
          )
        )))
  const familyName = fontData.fontInfo?.familyName || title || 'Kumiko'
  const variableBuildMasterNames = makeVariableBuildMasterNames(
    familyName,
    variableSources
  )
  // Features (and synthesized kerning) either compile into each master before
  // varLib merges, or once on the merged font — never both.
  const masterFontData = {
    ...fontData,
    openTypeFeatures: shouldCompileFeaturesBeforeVariableBuild
      ? fontData.openTypeFeatures
      : undefined,
    kerningGroups: shouldCompileFeaturesBeforeVariableBuild
      ? masterKerning.groups
      : undefined,
  }
  const bakedMasters: BakedMaster[] = variableSources.map((source, index) => {
    const buildNames = variableBuildMasterNames[index]
    const baked = bakeStaticInstanceGlyphs({
      fontData: wholeFontData,
      glyphs: glyphsWithAlternates,
      instance: {
        id: `source-${source.id}`,
        name: source.name,
        styleName: source.name,
        familyName,
        location: source.location,
        export: true,
      },
      includeBracketLayers: false,
    })
    if (baked.errors.length > 0) {
      throw new Error(formatVariableMasterBakeError(source, baked.errors))
    }
    const fileName = `master-${index + 1}.otf`
    return {
      fileName,
      buildNames,
      glyphs: baked.glyphs,
      source: {
        filename: fileName,
        name: buildNames.styleName,
        styleName: buildNames.styleName,
        familyName: buildNames.familyName,
        location: source.location,
      },
    }
  })

  const incompatibleGlyphs = findIncompatibleMasterGlyphs(
    glyphsWithAlternates,
    bakedMasters
  )
  if (incompatibleGlyphs.length > 0) {
    throw new Error(formatIncompatibleMasterError(incompatibleGlyphs))
  }

  const hasVerticalMetrics = bakedMasters.some((master) =>
    isSetVertically(master.glyphs)
  )
  const masters = await Promise.all(
    bakedMasters.map(async (master, index) => {
      const blob = await exportGlyphListAsBinary({
        fontData: {
          ...masterFontData,
          kerningPairs: undefined,
          verticalKerningPairs: undefined,
          ...(shouldCompileFeaturesBeforeVariableBuild &&
            masterKerning.pairs[index]),
        },
        glyphs: master.glyphs,
        format: 'otf',
        ...style,
        familyName,
        isSetVertically: hasVerticalMetrics,
      })
      return {
        fileName: master.fileName,
        fontBuffer: await blobToArrayBuffer(blob),
        source: master.source,
      }
    })
  )

  const variableExportInstances = getVariableBuildExportInstances(
    fontData.axes,
    fontData.exportInstances
  )
  const designspaceText = serializeDesignspace(
    getVariableBuildAxes(fontData.axes),
    masters.map((master) => master.source),
    brackets.flatMap(({ rules }) => rules),
    variableExportInstances,
    listPartLabels(axes, labels)
  )
  const defaultIndex = regularSources.findIndex(({ location }) =>
    locationsMatch(location, {}, axes)
  )
  // The worker takes the buffers of the masters away.
  const defaultMasterBuffer = masters[defaultIndex].fontBuffer.slice(0)
  const variableBuffer = await buildVariableFontWithFontTools(
    designspaceText,
    masters.map((master) => ({
      fileName: master.fileName,
      fontBuffer: master.fontBuffer,
    }))
  ).catch((error: unknown) => {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(
      `無法建立 Variable OTF（fontTools varLib 合併失敗）：${detail}`
    )
  })
  const styledBuffer = copyStyleClasses(defaultMasterBuffer, variableBuffer)
  const compiledBuffer = shouldCompileFeaturesBeforeVariableBuild
    ? styledBuffer
    : await compileManagedFontFeatures(
        styledBuffer,
        fontData.openTypeFeatures,
        {
          kerningGroups: fontData.kerningGroups,
          // The same in every master, but not in every part.
          ...masterKerning.pairs[defaultIndex],
          availableGlyphIds: new Set(glyphs.map((glyph) => glyph.id)),
        }
      )
  return new Blob([compiledBuffer], { type: 'font/otf' })
}
