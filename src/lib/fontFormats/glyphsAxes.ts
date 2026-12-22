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

const asRecord = (value: unknown): Raw =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Raw)
    : {}

export const findCustomParameter = (owner: Raw, name: string) =>
  (Array.isArray(owner.customParameters) ? owner.customParameters : [])
    .map(asRecord)
    .find((parameter) => parameter.name === name)

const toNumber = (value: unknown) =>
  value === undefined || value === null || value === ''
    ? undefined
    : Number.isFinite(Number(value))
      ? Number(value)
      : undefined

// Values listed by axis, or keyed by axis name as Kumiko used to write them.
const byAxis = (value: unknown, axisNames: string[]): [string, unknown][] =>
  Array.isArray(value)
    ? value.flatMap((entry, index) =>
        axisNames[index] ? [[axisNames[index], entry]] : []
      )
    : Object.entries(asRecord(value))

const orNull = <T>(entries: [string, T][]) =>
  entries.length > 0 ? Object.fromEntries(entries) : null

const readCoordinates = (value: unknown, axisNames: string[]) =>
  orNull(
    byAxis(value, axisNames).flatMap(([axis, entry]): [string, number][] => {
      const number = toNumber(entry)
      return number === undefined ? [] : [[axis, number]]
    })
  )

const readAxisRules = (value: unknown, axisNames: string[]) =>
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
  axisNames: string[]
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

export const readGlyphsLayerPlace = (
  layer: Raw,
  axisNames: string[],
  formatVersion: GlyphsVersion
): GlyphsLayerPlace => {
  const attributes = asRecord(layer.attributes)
  const place = {
    braceLocation: readCoordinates(attributes.coordinates, axisNames),
    bracketAxisRules: readAxisRules(attributes.axisRules, axisNames),
  }
  return formatVersion === 3 || place.braceLocation || place.bracketAxisRules
    ? place
    : readPlaceFromName(String(layer.name ?? ''), axisNames)
}

const isSamePlace = (a: GlyphsLayerPlace, b: GlyphsLayerPlace) =>
  JSON.stringify([a.braceLocation ?? null, a.bracketAxisRules ?? null]) ===
  JSON.stringify([b.braceLocation ?? null, b.bracketAxisRules ?? null])

export const writeGlyphsLayerPlace = (
  target: Raw,
  layer: GlyphsLayerPlace & { name?: string | null },
  axes: { name: string; defaultValue: number }[],
  formatVersion: GlyphsVersion
) => {
  const axisNames = axes.map(({ name }) => name)
  const { braceLocation, bracketAxisRules } = layer
  const coordinates =
    braceLocation &&
    axes.map(({ name, defaultValue }) => braceLocation[name] ?? defaultValue)
  const attributes = { ...asRecord(target.attributes) }
  delete attributes.coordinates
  delete attributes.axisRules
  if (formatVersion === 3) {
    if (coordinates) attributes.coordinates = coordinates
    if (bracketAxisRules) {
      attributes.axisRules = axisNames.map(
        (axis) => bracketAxisRules[axis] ?? {}
      )
    }
  } else if (braceLocation || bracketAxisRules) {
    const name = layer.name ?? ''
    if (!isSamePlace(readPlaceFromName(name, axisNames), layer)) {
      const { min, max } = bracketAxisRules?.[axisNames[0]] ?? {}
      const place = coordinates
        ? `{${coordinates.join(', ')}}`
        : min !== undefined
          ? `[${min}]`
          : max !== undefined
            ? `]${max}]`
            : ''
      const label = name.replace(/\{[^}]*\}|[[\]]\s*\d+\s*\]/g, '').trim()
      target.name = [label, place].filter(Boolean).join(' ')
    }
  }
  if (Object.keys(attributes).length > 0) target.attributes = attributes
  else delete target.attributes
}
