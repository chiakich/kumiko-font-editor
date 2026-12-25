import {
  G2_AXIS_FIELDS,
  findCustomParameter,
  getG2AxisNames,
  type AxisNames,
  toG2InstanceField,
  type GlyphsVersion,
} from '@/lib/fontFormats/glyphsAxes'
import {
  getGlyphsMasterId,
  type GlyphsDocument,
} from '@/lib/fontFormats/glyphsDocument'
import { locationsMatch } from '@/font/designspaceLocation'
import {
  mapAxesFromUserSpaceToSourceSpace,
  mapBackward,
  piecewiseLinearMap,
} from '@/font/fontra-ported/var-model'
import { getMasterName } from '@/lib/fontFormats/glyphsImport'
import {
  findAxesOfFile,
  readAxesOfOldProject,
} from '@/lib/fontFormats/glyphsOldAxes'
import type { FontAxis, FontData, FontSource } from '@/domain'

type Raw = Record<string, unknown>

export interface GlyphsSourceDocument {
  formatVersion: GlyphsVersion
  fields: Raw
  isFullyRead?: boolean
  // What was written for each field when the file was read, where the file
  // says it in another way.
  marks?: Record<string, string>
}

export interface MasterInput {
  fontData: FontData
  metadata: Raw
  formatVersion: GlyphsVersion
  source?: GlyphsSourceDocument
}

// For fonts that say nothing about their masters.
export const ONLY_MASTER_ID = 'master01'

const LINE_METRICS = [
  { type: 'ascender', key: 'ascender', part: 0.8 },
  { type: 'cap height', key: 'capHeight', part: 0.7 },
  { type: 'x-height', key: 'xHeight', part: 0.5 },
  { type: 'baseline', key: 'baseline', part: 0 },
  { type: 'descender', key: 'descender', part: -0.2 },
]
const G2_FIELD_NAMES = G2_AXIS_FIELDS.map(({ field }) => field)
const FIELDS_OF_VERSION = {
  2: [
    ...LINE_METRICS.map(({ key }) => key),
    ...G2_FIELD_NAMES,
    'weight',
    'width',
    'custom',
    'customName',
    'alignmentZones',
    'horizontalStems',
    'verticalStems',
    'italicAngle',
    'guideLines',
  ],
  3: [
    'axesValues',
    'metricValues',
    'stemValues',
    'numberValues',
    'guides',
    'properties',
  ],
}
export const WEIGHT_CLASSES: Record<string, number> = {
  Thin: 100,
  ExtraLight: 200,
  UltraLight: 200,
  Light: 300,
  Normal: 400,
  Regular: 400,
  Medium: 500,
  DemiBold: 600,
  SemiBold: 600,
  Bold: 700,
  UltraBold: 800,
  ExtraBold: 800,
  Black: 900,
  Heavy: 900,
}

const WIDTH_CLASSES: Record<string, number> = {
  'Ultra Condensed': 1,
  'Extra Condensed': 2,
  Condensed: 3,
  SemiCondensed: 4,
  'Medium (normal)': 5,
  'Semi Expanded': 6,
  Expanded: 7,
  'Extra Expanded': 8,
  'Ultra Expanded': 9,
}
type ClassNames = Record<string, number>
type LineMetric = (typeof LINE_METRICS)[number]

const asArray = (value: unknown): Raw[] =>
  Array.isArray(value) ? (value as Raw[]) : []
const omit = (record: Raw, keys: readonly string[]) =>
  Object.fromEntries(
    Object.entries(record).filter(([key]) => !keys.includes(key))
  )

export const listGlyphsAxes = (fontData: FontData) => {
  const userAxes = fontData.axes?.axes ?? []
  const axes = mapAxesFromUserSpaceToSourceSpace(userAxes) as FontAxis[]
  const defaults = Object.fromEntries(
    axes.map((axis) => [axis.name, axis.defaultValue])
  )
  const sources = Object.values(fontData.sources ?? {})
  const first =
    sources.find((item) => locationsMatch(item.location, defaults, axes)) ??
    sources[0]
  return { userAxes, axes, defaults, first }
}

// The master a file of this font would call the first comes first.
const listSources = (fontData: FontData): FontSource[] => {
  const { first } = listGlyphsAxes(fontData)
  if (!first) return [{ id: ONLY_MASTER_ID, name: 'Regular', location: {} }]
  return [
    first,
    ...Object.values(fontData.sources!).filter((item) => item !== first),
  ]
}

const isGlyphs3Master = (raw: Raw) =>
  Boolean(raw.axesValues || raw.metricValues)

const readRawValue = (raw: Raw, index: number, hasG2Fields: boolean) => {
  const field = G2_AXIS_FIELDS[index]
  const value = !hasG2Fields
    ? (raw.axesValues as unknown[] | undefined)?.[index]
    : field && (raw[field.field] ?? field.empty)
  return value === undefined ? undefined : Number(value)
}

const renameAxisLocations = (raw: Raw, renamed: Record<string, string>): Raw =>
  findCustomParameter(raw, 'Axis Location') && Object.keys(renamed).length > 0
    ? {
        ...raw,
        customParameters: asArray(raw.customParameters).map((parameter) =>
          parameter.name === 'Axis Location'
            ? {
                ...parameter,
                value: asArray(parameter.value).map((entry) => ({
                  ...entry,
                  Axis: renamed[String(entry.Axis)] ?? entry.Axis,
                })),
              }
            : parameter
        ),
      }
    : raw

// How a file of this font counts its axes, and what it says about them already.
export const describeGlyphsAxes = (input: MasterInput) => {
  const { metadata, formatVersion, source } = input
  const fileMasters = asArray(metadata.fontMasters)
  const { fontData, renamed } = readAxesOfOldProject({
    fontData: input.fontData,
    raws: fileMasters,
    customParameters: metadata.customParameters,
    source,
  })
  const listed = listGlyphsAxes(fontData)
  const rawVersion =
    source?.formatVersion ?? (fileMasters.some(isGlyphs3Master) ? 3 : 2)
  const isFromG2 = fileMasters.length > 0 && rawVersion === 2
  const axisList = findCustomParameter(metadata, 'Axes')?.value
  const g2 = getG2AxisNames(
    listed.axes,
    Array.isArray(axisList) ? (axisList as Raw[]) : undefined,
    isFromG2
  )
  if (formatVersion === 2 && g2.names.length > G2_AXIS_FIELDS.length) {
    throw new Error(
      `Glyphs 2 檔案最多只能有 ${G2_AXIS_FIELDS.length} 個軸，請改用 Glyphs 3 格式匯出。`
    )
  }
  // Kumiko used to write the fields of Glyphs 2 into Glyphs 3 files too.
  const hasG2Fields =
    rawVersion === 2 ||
    (fileMasters.every(({ axesValues }) => !axesValues) &&
      fileMasters.some((raw) => G2_FIELD_NAMES.some((field) => field in raw)))
  const listedInFile = hasG2Fields
    ? Array.isArray(axisList)
      ? (axisList as Raw[]).map(({ Name, Tag }) => [Name, Tag])
      : G2_AXIS_FIELDS.map(({ name, tag }) => [name, tag])
    : source
      ? asArray(source.fields.axes).map(({ name, tag }) => [name, tag])
      : listed.axes.map(({ name, tag }) => [name, tag])
  const fileAxes = listedInFile.map(([name, tag], index) => {
    const values = new Map(
      fileMasters.map((raw, position) => [
        getGlyphsMasterId(raw, position),
        readRawValue(raw, index, hasG2Fields),
      ])
    )
    const isUnused =
      hasG2Fields &&
      !Array.isArray(axisList) &&
      index > 0 &&
      new Set(values.values()).size === 1
    return { name: String(name), tag: String(tag), values, isUnused }
  })
  const fileNames: AxisNames = findAxesOfFile(
    fileAxes,
    listed.axes,
    fontData.sources
  ).map((axis) => axis?.name ?? null)
  const newNames = Object.fromEntries(
    fileAxes.flatMap(({ name }, index) => {
      const own = fileNames[index]
      return own && own !== name ? [[name, own]] : []
    })
  )
  const renameIn = (raw: Raw) => renameAxisLocations(raw, newNames)
  const raws = fileMasters.map(renameIn)
  return {
    ...listed,
    fontData,
    renamed,
    fileNames,
    hasG2Fields,
    raws,
    rawInstances: asArray(metadata.instances).map(renameIn),
    rawVersion,
    isFromG2,
    isSameVersion: raws.length > 0 && rawVersion === formatVersion,
    g2,
    axisNames:
      formatVersion === 2 ? g2.names : listed.axes.map(({ name }) => name),
  }
}
type GlyphsAxesInfo = ReturnType<typeof describeGlyphsAxes>

const readRawMetric = (raw: Raw | undefined, metrics: Raw[], type: string) => {
  const metric = LINE_METRICS.find((item) => item.type === type)
  const key = metric?.key ?? 'italicAngle'
  const index = metrics.findIndex((item) => item.type === type && !item.filter)
  const value = raw?.metricValues
    ? (asArray(raw.metricValues)[index]?.pos ?? (index < 0 ? undefined : 0))
    : raw?.[key]
  return typeof value === 'number' ? value : undefined
}

const toAxisLocation = (axes: FontAxis[], user: Record<string, number>) => ({
  name: 'Axis Location',
  value: axes.map(({ name }) => ({
    Axis: name,
    Location: Math.round(user[name] * 100) / 100,
  })),
})

const buildInstances = (
  { fontData, formatVersion, source }: MasterInput,
  {
    rawInstances: raws,
    userAxes,
    axes,
    defaults,
    rawVersion,
    g2,
    fileNames,
    axisNames,
    hasG2Fields,
  }: GlyphsAxesInfo
): Raw[] => {
  const placeAt = (location: Record<string, number>) => {
    if (formatVersion === 3) {
      const axesValues = axes.map(({ name }) => location[name])
      return axes.length > 0 ? { axesValues } : {}
    }
    return Object.fromEntries(
      g2.names.flatMap((name, index) =>
        name ? [[toG2InstanceField(G2_AXIS_FIELDS[index]), location[name]]] : []
      )
    )
  }
  if (raws.length > 0) {
    const isSameVersion = rawVersion === formatVersion
    const isSameOrder =
      axes.every(({ name }) => fileNames.includes(name)) &&
      axisNames.every((name, index) => name === (fileNames[index] ?? null)) &&
      (formatVersion === 2 || axisNames.length === fileNames.length)
    if (isSameVersion && (isSameOrder || !source)) return raws
    return raws.map((raw) => {
      const location = Object.fromEntries(
        axes.map(({ name }) => {
          const position = fileNames.indexOf(name)
          const field = G2_AXIS_FIELDS[position]
          const value = !hasG2Fields
            ? asArray(raw.axesValues)[position]
            : field && (raw[toG2InstanceField(field)] ?? field.empty)
          return [name, Number(value ?? defaults[name])]
        })
      )
      const placed = {
        ...omit(raw, ['axesValues', ...G2_AXIS_FIELDS.map(toG2InstanceField)]),
        ...placeAt(location),
      }
      if (isSameVersion) return placed
      return {
        ...placed,
        weightClass: convertClass(raw.weightClass, WEIGHT_CLASSES),
        widthClass: convertClass(raw.widthClass, WIDTH_CLASSES),
      }
    })
  }
  const hasMapping = userAxes.some(({ mapping }) => mapping?.length)
  return (fontData.exportInstances ?? []).map((instance) => {
    const location = { ...defaults, ...instance.location }
    const toClass = (value: number | undefined, classes: ClassNames) =>
      formatVersion === 3 ? value : convertClass(value, classes)
    return {
      ...placeAt(location),
      ...(hasMapping && {
        customParameters: [
          toAxisLocation(axes, mapBackward(location, userAxes)),
        ],
      }),
      exports: instance.export ? undefined : 0,
      isBold: instance.isBold ? 1 : undefined,
      isItalic: instance.isItalic ? 1 : undefined,
      name: instance.styleName || instance.name,
      weightClass: toClass(instance.weightClass, WEIGHT_CLASSES),
      widthClass: toClass(instance.widthClass, WIDTH_CLASSES),
    }
  })
}

// Glyphs 2 has names where Glyphs 3 has numbers.
const convertClass = (value: unknown, classes: ClassNames) =>
  typeof value === 'number'
    ? Object.keys(classes).find((name) => classes[name] === value)
    : classes[String(value)]

// The name that the importer makes up for a master without one.
const isMadeUpName = (name: string, axes: FontAxis[]) =>
  axes.length > 0 &&
  axes.every((axis) => name.includes(`${axis.name} `)) &&
  /\d$/.test(name)

const sortWords = (name: string) => name.split(' ').sort().join(' ')

const isRenamed = (name: string, raw: Raw, axes: FontAxis[]) =>
  Boolean(name) &&
  !isMadeUpName(name, axes) &&
  sortWords(name) !== sortWords(getMasterName(raw, {}))

// Where the axes of the font are for the user, as the file's masters say it.
const readAxisLocations = (raws: Raw[], info: GlyphsAxesInfo) =>
  Object.fromEntries(
    info.axes.map(({ name }) => [
      name,
      Object.fromEntries(
        raws.flatMap((raw) => {
          const list = findCustomParameter(raw, 'Axis Location')?.value
          const place = asArray(list).find(({ Axis }) => Axis === name)
          const value = readRawLocation(raw, info)[name]
          return place && value !== undefined
            ? [[value, Number(place.Location)]]
            : []
        })
      ),
    ])
  )

const readRawLocation = (
  raw: Raw,
  { axes, fileNames, hasG2Fields }: GlyphsAxesInfo
) =>
  Object.fromEntries(
    axes.map(({ name }) => [
      name,
      readRawValue(raw, fileNames.indexOf(name), hasG2Fields),
    ])
  )

// What a file says about axes, masters and instances. Masters that came from a
// file keep the fields that Kumiko does not know.
export const buildGlyphsMasterFields = (
  input: MasterInput
): { fields: GlyphsDocument; masterIds: string[] } => {
  const { metadata, formatVersion, source } = input
  const info = describeGlyphsAxes(input)
  const { fontData } = info
  const { userAxes, axes, defaults, raws, isSameVersion, axisNames } = info
  const sources = listSources(fontData)
  const rawById = new Map(
    raws.map((raw, index) => [getGlyphsMasterId(raw, index), raw])
  )
  const rawMetrics = asArray(source?.fields.metrics)
  const metrics: Raw[] =
    isSameVersion && raws.some(({ metricValues }) => metricValues)
      ? rawMetrics
      : LINE_METRICS.map(({ type }) => ({ type }))
  const angleOf = (item: FontSource) =>
    item.italicAngle ??
    readRawMetric(rawById.get(item.id), rawMetrics, 'italic angle') ??
    0
  if (!isSameVersion && sources.some(angleOf)) {
    metrics.push({ type: 'italic angle' })
  }

  const metricOf = (item: FontSource, metric: LineMetric) =>
    item.lineMetricsHorizontalLayout?.[metric.key]?.value ??
    readRawMetric(rawById.get(item.id), rawMetrics, metric.type) ??
    fontData.lineMetricsHorizontalLayout?.[metric.key]?.value ??
    Math.round((fontData.unitsPerEm ?? 1000) * metric.part)

  const buildMetrics = (item: FontSource): Raw => {
    const angle = angleOf(item)
    if (formatVersion === 2) {
      const values = LINE_METRICS.filter(({ key }) => key !== 'baseline').map(
        (metric) => [metric.key, metricOf(item, metric)]
      )
      return {
        ...Object.fromEntries(values),
        ...(angle && { italicAngle: angle }),
      }
    }
    const template = isSameVersion ? asArray(raws[0].metricValues) : []
    return {
      metricValues: metrics.map(({ type, filter }, index) => {
        const metric = LINE_METRICS.find((entry) => entry.type === type)
        if (type === 'italic angle') return { pos: angle || undefined }
        if (!metric || filter) return template[index] ?? {}
        return {
          ...template[index],
          pos: metricOf(item, metric) || undefined,
        }
      }),
    }
  }

  // What was changed in Kumiko, for a master that keeps its fields.
  const editMetrics = (item: FontSource, raw: Raw): Raw => {
    const edited = LINE_METRICS.flatMap((metric) => {
      const value = item.lineMetricsHorizontalLayout?.[metric.key]?.value
      return value !== undefined &&
        value !== readRawMetric(raw, rawMetrics, metric.type)
        ? [{ ...metric, value }]
        : []
    })
    if (edited.length === 0) return {}
    if (!raw.metricValues) {
      return Object.fromEntries(edited.map(({ key, value }) => [key, value]))
    }
    return {
      metricValues: rawMetrics.map(({ type, filter }, index) => {
        const edit = !filter && edited.find((item) => item.type === type)
        const before = asArray(raw.metricValues)[index] ?? {}
        return edit ? { ...before, pos: edit.value || undefined } : before
      }),
    }
  }

  const placeMaster = (item: FontSource, raw: Raw | undefined): Raw => {
    const location = { ...defaults, ...item.location }
    if (formatVersion === 3) {
      const axesValues = axes.map(({ name }) => location[name])
      return axes.length > 0 ? { axesValues } : {}
    }
    return Object.fromEntries(
      axisNames.flatMap((name, index) => {
        const { field, empty } = G2_AXIS_FIELDS[index]
        if (!name) return []
        const isUnsaid =
          raw && raw[field] === undefined && location[name] === empty
        return isUnsaid ? [] : [[field, location[name]]]
      })
    )
  }

  const madeUpNames = sources.filter(({ name }) => isMadeUpName(name, axes))
  const nameMaster = ({ name }: FontSource) =>
    !name || (madeUpNames.length === 1 && isMadeUpName(name, axes))
      ? 'Regular'
      : name

  const hasMapping = userAxes.some(({ mapping }) => mapping?.length)
  const rawLocations = readAxisLocations(raws, info)
  const locateForUser = (item: FontSource): Raw | null => {
    const location = { ...defaults, ...item.location }
    const isRawMapped = raws.some((raw) =>
      findCustomParameter(raw, 'Axis Location')
    )
    if (!hasMapping && !isRawMapped) return null
    const user = hasMapping
      ? mapBackward(location, userAxes)
      : Object.fromEntries(
          axes.map(({ name }) => [
            name,
            piecewiseLinearMap(location[name], rawLocations[name]),
          ])
        )
    return toAxisLocation(axes, user)
  }

  const needsAxisList = formatVersion === 2 && info.g2.needsAxisList
  const buildMaster = (item: FontSource): Raw => {
    const raw = rawById.get(item.id)
    const place = placeMaster(
      item,
      isSameVersion && !needsAxisList ? raw : undefined
    )
    if (raw && isSameVersion) {
      return {
        ...(needsAxisList || (info.hasG2Fields && formatVersion === 3)
          ? omit(raw, G2_FIELD_NAMES)
          : raw),
        ...place,
        ...editMetrics(item, raw),
        ...(isRenamed(item.name, raw, axes) && { name: item.name }),
      }
    }
    const parameters = [...asArray(raw?.customParameters)]
    const userLocation = locateForUser(item)
    if (
      userLocation &&
      !findCustomParameter({ customParameters: parameters }, 'Axis Location')
    ) {
      parameters.push(userLocation)
    }
    return {
      ...omit(raw ?? {}, FIELDS_OF_VERSION[formatVersion === 3 ? 2 : 3]),
      ...buildMetrics(item),
      ...place,
      ...(parameters.length > 0 && { customParameters: parameters }),
      id: item.id,
      name: nameMaster(item),
    }
  }

  const rawAxes = isSameVersion ? asArray(source?.fields.axes) : []
  return {
    masterIds: sources.map(({ id }) => id),
    fields: {
      fontMaster: sources.map(buildMaster),
      instances: buildInstances(input, info),
      customParameters: [
        ...asArray(metadata.customParameters).filter(
          ({ name }) =>
            name !== 'Axes' || (formatVersion === 2 && !needsAxisList)
        ),
        ...(needsAxisList
          ? [
              {
                name: 'Axes',
                value: axes.map(({ name, tag }) => ({ Name: name, Tag: tag })),
              },
            ]
          : []),
      ],
      ...(formatVersion === 3 && {
        ...(axes.length > 0 && {
          axes: axes.map(({ name, tag, hidden }) => ({
            ...rawAxes.find((axis) => axis.name === name),
            name,
            tag,
            ...(hidden && { hidden: 1 }),
          })),
        }),
        metrics,
      }),
    } as GlyphsDocument,
  }
}
