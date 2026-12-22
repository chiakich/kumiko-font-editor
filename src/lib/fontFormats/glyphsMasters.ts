import {
  G2_AXIS_FIELDS,
  findCustomParameter,
  toG2InstanceField,
  type G2AxisField,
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
} from '@/font/fontra-ported/var-model'
import { getMasterName } from '@/lib/fontFormats/glyphsImport'
import type { FontAxis, FontData, FontSource } from '@/domain'

type Raw = Record<string, unknown>

export interface GlyphsSourceDocument {
  formatVersion: GlyphsVersion
  fields: Raw
}

interface MasterInput {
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
const FIELDS_OF_VERSION = {
  2: [
    ...LINE_METRICS.map(({ key }) => key),
    ...G2_AXIS_FIELDS.map(({ field }) => field),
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
const WEIGHT_CLASSES: Record<string, number> = {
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

const getG2Fields = (axes: FontAxis[], hasAxisList: boolean) => {
  const byTag = axes.map(({ tag }) =>
    G2_AXIS_FIELDS.find((field) => field.tag === tag)
  )
  return !hasAxisList && byTag.every(Boolean)
    ? (byTag as G2AxisField[])
    : G2_AXIS_FIELDS.slice(0, axes.length)
}

const getLineMetric = (
  fontData: FontData,
  source: FontSource,
  { key, part }: (typeof LINE_METRICS)[number]
) =>
  (
    source.lineMetricsHorizontalLayout?.[key] ??
    fontData.lineMetricsHorizontalLayout?.[key]
  )?.value ?? Math.round((fontData.unitsPerEm ?? 1000) * part)

const makeAxisLocation = (location: Raw, axes: FontAxis[]) => {
  const user = mapBackward(location as Record<string, number>, axes)
  return {
    name: 'Axis Location',
    value: axes.map(({ name }) => ({
      Axis: name,
      Location: Math.round(user[name] * 100) / 100,
    })),
  }
}

const buildInstances = (
  { fontData, metadata, formatVersion }: MasterInput,
  rawVersion: GlyphsVersion,
  g2Fields: readonly G2AxisField[],
  rawG2Fields: readonly G2AxisField[]
): Raw[] => {
  const { axes, defaults } = listGlyphsAxes(fontData)
  const placeAt = (values: number[]) =>
    formatVersion === 3
      ? axes.length > 0
        ? { axesValues: values }
        : {}
      : Object.fromEntries(
          g2Fields.map((field, index) => [
            toG2InstanceField(field),
            values[index],
          ])
        )
  const raws = asArray(metadata.instances)
  if (raws.length > 0) {
    if (rawVersion === formatVersion) return raws
    return raws.map((raw) => {
      const values = axes.map((axis, index) =>
        Number(
          (rawVersion === 3
            ? asArray(raw.axesValues)[index]
            : raw[toG2InstanceField(rawG2Fields[index])]) ??
            (rawVersion === 2 ? rawG2Fields[index].empty : defaults[axis.name])
        )
      )
      const weight = raw.weightClass
      return {
        ...omit(raw, [
          'axesValues',
          'weightClass',
          'widthClass',
          ...G2_AXIS_FIELDS.map(toG2InstanceField),
        ]),
        ...placeAt(values),
        weightClass:
          formatVersion === 3
            ? WEIGHT_CLASSES[String(weight)]
            : getWeightName(Number(weight)),
      }
    })
  }
  return (fontData.exportInstances ?? []).map((instance) => ({
    ...placeAt(
      axes.map(({ name }) => instance.location[name] ?? defaults[name])
    ),
    exports: instance.export ? undefined : 0,
    isBold: instance.isBold ? 1 : undefined,
    isItalic: instance.isItalic ? 1 : undefined,
    name: instance.styleName || instance.name,
    weightClass:
      formatVersion === 3
        ? instance.weightClass
        : getWeightName(instance.weightClass),
  }))
}

const getWeightName = (weightClass: number | undefined) =>
  Object.keys(WEIGHT_CLASSES).find(
    (name) => WEIGHT_CLASSES[name] === weightClass
  )

// What a file says about axes, masters and instances. Masters that came from a
// file keep the fields that Kumiko does not know.
export const buildGlyphsMasterFields = (
  input: MasterInput
): { fields: GlyphsDocument; masterIds: string[] } => {
  const { fontData, metadata, formatVersion, source } = input
  const { userAxes, axes, defaults } = listGlyphsAxes(fontData)
  const sources = listSources(fontData)
  const raws = asArray(metadata.fontMasters)
  const rawById = new Map(
    raws.map((raw, index) => [getGlyphsMasterId(raw, index), raw])
  )
  const rawVersion =
    source?.formatVersion ??
    (raws.some((raw) => raw.axesValues || raw.metricValues) ? 3 : 2)
  const isSameVersion = raws.length > 0 && rawVersion === formatVersion

  const customParameters = asArray(metadata.customParameters)
  const hadAxisList = Boolean(findCustomParameter(metadata, 'Axes'))
  const g2Fields = getG2Fields(axes, hadAxisList)
  const needsAxisList =
    formatVersion === 2 &&
    !hadAxisList &&
    g2Fields.some((field, index) => field.tag !== axes[index].tag)

  const rawMetrics = isSameVersion ? asArray(source?.fields.metrics) : []
  const metrics: Raw[] =
    rawMetrics.length > 0
      ? rawMetrics
      : LINE_METRICS.map(({ type }) => ({ type }))
  const buildMetrics = (item: FontSource): Raw => {
    if (formatVersion === 2) {
      return Object.fromEntries(
        LINE_METRICS.filter(({ key }) => key !== 'baseline').map((metric) => [
          metric.key,
          getLineMetric(fontData, item, metric),
        ])
      )
    }
    const template = isSameVersion ? asArray(raws[0].metricValues) : []
    return {
      metricValues: metrics.map(({ type }, index) => {
        const metric = LINE_METRICS.find((entry) => entry.type === type)
        const value = metric && getLineMetric(fontData, item, metric)
        return {
          ...template[index],
          ...(metric && { pos: value || undefined }),
        }
      }),
    }
  }

  const buildMaster = (item: FontSource): Raw => {
    const values = axes.map(({ name }) => item.location[name] ?? defaults[name])
    const place: Raw =
      formatVersion === 3
        ? axes.length > 0
          ? { axesValues: values }
          : {}
        : Object.fromEntries(
            g2Fields.map(({ field }, index) => [field, values[index]])
          )
    const raw = rawById.get(item.id)
    if (raw && isSameVersion) {
      const isRenamed =
        item.name && item.name !== getMasterName(raw, item.location)
      return { ...raw, ...place, ...(isRenamed && { name: item.name }) }
    }
    const parameters = [...asArray(raw?.customParameters)]
    if (
      userAxes.some(({ mapping }) => mapping?.length) &&
      !findCustomParameter({ customParameters: parameters }, 'Axis Location')
    ) {
      parameters.push(
        makeAxisLocation(
          Object.fromEntries(
            axes.map(({ name }, index) => [name, values[index]])
          ),
          userAxes
        )
      )
    }
    return {
      ...omit(raw ?? {}, FIELDS_OF_VERSION[formatVersion === 3 ? 2 : 3]),
      ...buildMetrics(item),
      ...place,
      ...(parameters.length > 0 && { customParameters: parameters }),
      id: item.id,
      name: item.name || 'Regular',
    }
  }

  const rawAxes = isSameVersion ? asArray(source?.fields.axes) : []
  return {
    masterIds: sources.map(({ id }) => id),
    fields: {
      fontMaster: sources.map(buildMaster),
      instances: buildInstances(
        input,
        rawVersion,
        g2Fields,
        getG2Fields(axes, hadAxisList)
      ),
      customParameters: [
        ...customParameters.filter(
          ({ name }) => formatVersion === 2 || name !== 'Axes'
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
