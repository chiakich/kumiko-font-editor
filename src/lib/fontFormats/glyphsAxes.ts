import type { GlyphLayerData } from '@/domain'

type Raw = Record<string, unknown>
export type GlyphsVersion = 2 | 3
export type GlyphsLayerPlace = Pick<
  GlyphLayerData,
  'braceLocation' | 'bracketAxisRules'
>

// Glyphs 2 has no list of axes: an axis is one of these fields.
export const G2_AXIS_FIELDS = [
  { tag: 'wght', name: 'Weight', field: 'weightValue', empty: 100 },
  { tag: 'wdth', name: 'Width', field: 'widthValue', empty: 100 },
  { tag: 'XXXX', name: 'Custom', field: 'customValue', empty: 0 },
  { tag: '', name: '', field: 'customValue1', empty: 0 },
  { tag: '', name: '', field: 'customValue2', empty: 0 },
  { tag: '', name: '', field: 'customValue3', empty: 0 },
] as const
export type G2AxisField = (typeof G2_AXIS_FIELDS)[number]

// weightValue of a master is interpolationWeight of an instance.
export const toG2InstanceField = ({ field }: G2AxisField) => {
  const [, name, index] = field.match(/^(\w+)Value(\d?)$/)!
  return `interpolation${name[0].toUpperCase()}${name.slice(1)}${index}`
}

// Names by position in the file; null where Kumiko has no axis for it.
export type AxisNames = readonly (string | null)[]

// Glyphs 2 reads values by position, and only knows the names of the first
// three positions. Anything else needs a list of axes in the font.
export const getG2AxisNames = (
  axes: { name: string; tag: string }[],
  axisList: Raw[] | undefined,
  isFromG2: boolean
): { names: AxisNames; needsAxisList: boolean } => {
  const listed = axisList?.map(({ Name }) => String(Name))
  if (listed && axes.every(({ name }) => listed.includes(name))) {
    return {
      names: listed.map((name) =>
        axes.some((axis) => axis.name === name) ? name : null
      ),
      needsAxisList: false,
    }
  }
  // The file's list no longer fits, so the project's axes take its place.
  if (listed)
    return { names: axes.map(({ name }) => name), needsAxisList: true }
  const positions = axes.map(({ tag }) =>
    G2_AXIS_FIELDS.findIndex((field) => field.tag === tag)
  )
  const isOwnOrder = positions.every((position, index) => position === index)
  const isKnown = positions.every((position) => position >= 0)
  const isNamed = axes.every(
    ({ name }, index) => G2_AXIS_FIELDS[positions[index]]?.name === name
  )
  if (!isNamed) {
    return { names: axes.map(({ name }) => name), needsAxisList: true }
  }
  if (isOwnOrder || (isFromG2 && isKnown)) {
    return {
      names: Array.from(
        { length: Math.max(0, ...positions) + 1 },
        (_, index) =>
          positions.includes(index) ? axes[positions.indexOf(index)].name : null
      ),
      needsAxisList: false,
    }
  }
  return { names: axes.map(({ name }) => name), needsAxisList: true }
}

const asRecord = (value: unknown): Raw =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Raw)
    : {}

export const findCustomParameter = (owner: Raw, name: string) =>
  (Array.isArray(owner.customParameters) ? owner.customParameters : [])
    .map(asRecord)
    .find((parameter) => parameter.name === name && !parameter.disabled)

const toNumber = (value: unknown) =>
  value === undefined || value === null || value === ''
    ? undefined
    : Number.isFinite(Number(value))
      ? Number(value)
      : undefined

// Values listed by axis, or keyed by axis name as Kumiko used to write them.
const byAxis = (value: unknown, axisNames: AxisNames): [string, unknown][] =>
  Array.isArray(value)
    ? value.flatMap((entry, index) =>
        axisNames[index] ? [[axisNames[index], entry]] : []
      )
    : Object.entries(asRecord(value))

const orNull = <T>(entries: [string, T][]) =>
  entries.length > 0 ? Object.fromEntries(entries) : null

const readCoordinates = (value: unknown, axisNames: AxisNames) =>
  orNull(
    byAxis(value, axisNames).flatMap(([axis, entry]): [string, number][] => {
      const number = toNumber(entry)
      return number === undefined ? [] : [[axis, number]]
    })
  )

const readAxisRules = (value: unknown, axisNames: AxisNames) =>
  orNull(
    byAxis(value, axisNames).flatMap(
      ([axis, entry]): [string, { min?: number; max?: number }][] => {
        const min = toNumber(asRecord(entry).min)
        const max = toNumber(asRecord(entry).max)
        if (min === undefined && max === undefined) return []
        return [
          [
            axis,
            {
              ...(min !== undefined && { min }),
              ...(max !== undefined && { max }),
            },
          ],
        ]
      }
    )
  )

// Glyphs 2 puts it in the name: `Light {90, 100}`, `Bold [300]`, `Bold ]300]`.
const readPlaceFromName = (
  name: string,
  axisNames: AxisNames
): GlyphsLayerPlace => {
  const brace = name
    .match(/\{([^}]*)\}/)?.[1]
    .split(',')
    .map(toNumber)
  const bracket = name.match(/([[\]])\s*(\d+)\s*\]/)
  return {
    braceLocation: brace?.every((value) => value !== undefined)
      ? readCoordinates(brace, axisNames)
      : null,
    bracketAxisRules:
      bracket && axisNames[0]
        ? {
            [axisNames[0]]: {
              [bracket[1] === '[' ? 'min' : 'max']: Number(bracket[2]),
            },
          }
        : null,
  }
}

// Axes that a layer does not mention are where its master is.
export const readGlyphsLayerPlace = (
  layer: Raw,
  axisNames: AxisNames,
  formatVersion: GlyphsVersion,
  masterLocation: Record<string, number> = {}
): GlyphsLayerPlace => {
  // Kumiko used to call them attributes.
  const attributes = { ...asRecord(layer.attributes), ...asRecord(layer.attr) }
  const fromAttributes = {
    braceLocation: readCoordinates(attributes.coordinates, axisNames),
    bracketAxisRules: readAxisRules(attributes.axisRules, axisNames),
  }
  const place =
    formatVersion === 3 ||
    fromAttributes.braceLocation ||
    fromAttributes.bracketAxisRules
      ? fromAttributes
      : readPlaceFromName(String(layer.name ?? ''), axisNames)
  return {
    ...place,
    braceLocation: place.braceLocation && {
      ...masterLocation,
      ...place.braceLocation,
    },
  }
}

const hasPlace = ({ braceLocation, bracketAxisRules }: GlyphsLayerPlace) =>
  Boolean(braceLocation || bracketAxisRules)

const describePlace = (
  { braceLocation, bracketAxisRules }: GlyphsLayerPlace,
  axisNames: AxisNames
) =>
  JSON.stringify(
    axisNames.map((name) => [
      name && braceLocation?.[name],
      name && bracketAxisRules?.[name]?.min,
      name && bracketAxisRules?.[name]?.max,
    ])
  )

export interface GlyphsPlaceContext {
  axisNames: AxisNames
  formatVersion: GlyphsVersion
  isFromG2: boolean
  masterLocation: Record<string, number>
}

const makeG2LayerName = (
  name: string,
  layer: GlyphsLayerPlace,
  { axisNames, masterLocation, isFromG2 }: GlyphsPlaceContext
) => {
  const inName = readGlyphsLayerPlace({ name }, axisNames, 2, masterLocation)
  if (!hasPlace(layer)) {
    // Any other layer must not become a special one by its name.
    return hasPlace(inName) && !isFromG2
      ? name.replace(/[[{]/g, '(').replace(/[\]}]/g, ')')
      : name
  }
  const { braceLocation, bracketAxisRules } = layer
  const location = braceLocation && { ...masterLocation, ...braceLocation }
  const wanted = { braceLocation: location, bracketAxisRules }
  if (describePlace(inName, axisNames) === describePlace(wanted, axisNames)) {
    return name
  }
  const { min, max } = bracketAxisRules?.[axisNames[0] ?? ''] ?? {}
  const values = axisNames.map((axis, index) =>
    axis ? (location?.[axis] ?? 0) : G2_AXIS_FIELDS[index].empty
  )
  const place = location
    ? `{${values.join(', ')}}`
    : min !== undefined
      ? `[${Math.round(min)}]`
      : max !== undefined
        ? `]${Math.round(max)}]`
        : ''
  const label = name.replace(/\{[^}]*\}|[[\]]\s*\d+\s*\]/g, '').trim()
  return [label, place].filter(Boolean).join(' ')
}

const setRecord = (target: Raw, key: string, value: Raw) => {
  const isEmpty = Object.values(value).every((item) => item === undefined)
  if (isEmpty) delete target[key]
  else target[key] = value
}

export const writeGlyphsLayerPlace = (
  target: Raw,
  layer: GlyphsLayerPlace & { name?: string | null },
  context: GlyphsPlaceContext
) => {
  const { braceLocation, bracketAxisRules } = layer
  const { axisNames, masterLocation } = context
  if (context.formatVersion === 2) {
    target.name = makeG2LayerName(layer.name ?? '', layer, context)
  }
  // Projects from before Kumiko read these fields only have them in the source.
  if (!hasPlace(layer)) return
  const { coordinates, axisRules, ...oldAttributes } = asRecord(
    target.attributes
  )
  const attributes = { coordinates, axisRules, ...asRecord(target.attr) }
  // The rest belongs to the axes that a smart glyph has of its own.
  const ownCoordinates = Array.isArray(attributes.coordinates)
    ? attributes.coordinates.slice(axisNames.length)
    : []
  if (readCoordinates(attributes.coordinates, axisNames)) {
    delete attributes.coordinates
  }
  if (readAxisRules(attributes.axisRules, axisNames))
    delete attributes.axisRules
  if (context.formatVersion === 3) {
    if (braceLocation) {
      const location = { ...masterLocation, ...braceLocation }
      attributes.coordinates = [
        ...axisNames.map((name) => location[name!] ?? 0),
        ...ownCoordinates,
      ]
    }
    if (bracketAxisRules) {
      attributes.axisRules = axisNames.map(
        (name) => bracketAxisRules[name!] ?? {}
      )
    }
  }
  setRecord(target, 'attr', attributes)
  setRecord(target, 'attributes', oldAttributes)
}
