import {
  G2_AXIS_FIELDS,
  type G2AxisField,
  type GlyphsVersion,
} from '@/lib/fontFormats/glyphsAxes'
import {
  getGlyphsMasterId,
  type GlyphsDocument,
} from '@/lib/fontFormats/glyphsDocument'
import {
  getMasterName,
  readGlyphsDesignspace,
} from '@/lib/fontFormats/glyphsImport'
import type { FontAxis, FontData, FontSource } from '@/domain'

type Raw = Record<string, unknown>

interface OldAxesInput {
  fontData: FontData
  raws: Raw[]
  customParameters: unknown
  source:
    | { formatVersion: GlyphsVersion; fields: Raw; isFullyRead?: boolean }
    | undefined
}

export interface FileAxes {
  fontData: FontData
  // From what the project calls an axis to what the file calls it.
  renamed: Record<string, string>
}

export const renameAxes = <T>(
  byName: Record<string, T>,
  renamed: Record<string, string>
): Record<string, T> =>
  Object.fromEntries(
    Object.entries(byName).map(([name, value]) => [
      renamed[name] ?? name,
      value,
    ])
  )

// The importer used to know only weight, width and custom, called them so
// whatever the file said, and took 100 for what a master did not say.
const readOldLocations = (raws: Raw[]) => {
  const valueOf = (raw: Raw, field: string) =>
    typeof raw[field] === 'number' ? (raw[field] as number) : 100
  const fields = G2_AXIS_FIELDS.slice(0, 3).filter(
    ({ field, tag }) =>
      tag === 'wght' ||
      raws.some((raw) => valueOf(raw, field) !== valueOf(raws[0], field))
  )
  return {
    fields,
    locations: raws.map((raw) =>
      Object.fromEntries(
        fields.map(({ name, field }) => [name, valueOf(raw, field)])
      )
    ),
  }
}

const RANGE_KEYS = ['minValue', 'defaultValue', 'maxValue'] as const

// Older projects get what their file says, except where they were edited.
export const readAxesOfOldProject = ({
  fontData,
  raws,
  customParameters,
  source,
}: OldAxesInput): FileAxes => {
  if (!source || source.isFullyRead || raws.length === 0) {
    return { fontData, renamed: {} }
  }
  const axes = fontData.axes?.axes ?? []
  const sources = Object.values(fontData.sources ?? {})
  const old = readOldLocations(raws)
  const oldById = new Map(
    raws.map((raw, index) => [
      getGlyphsMasterId(raw, index),
      { raw, location: old.locations[index] },
    ])
  )
  const file = readGlyphsDesignspace({
    ...source.fields,
    '.formatVersion': source.formatVersion,
    customParameters,
    fontMaster: raws,
  } as GlyphsDocument)
  const fileById = new Map(file.masters.map((master) => [master.id, master]))

  const findInFile = (field: G2AxisField) => {
    const name = file.axisNames[G2_AXIS_FIELDS.indexOf(field)]
    return file.axes.axes.find((axis) =>
      source.formatVersion === 2 ? axis.name === name : axis.tag === field.tag
    )
  }
  const known = old.fields.map((field) => {
    const own =
      axes.find(({ name }) => name === field.name) ??
      axes.find(({ tag }) => tag === field.tag)
    const inFile = findInFile(field)
    const valueBefore = (id: string) =>
      (oldById.get(id)?.location ?? old.locations[0])[field.name]
    const isUsed =
      inFile ||
      sources.some(
        ({ id, location }) =>
          own && (location[own.name] ?? valueBefore(id)) !== valueBefore(id)
      )
    const name = own?.name === field.name && inFile ? inFile.name : own?.name
    return { field, own, inFile, isUsed, name }
  })
  const renamed = Object.fromEntries(
    known.flatMap(({ own, name }) => (own && name ? [[own.name, name]] : []))
  )
  const added = axes.filter((axis) => !known.some(({ own }) => own === axis))
  const findAdded = (axis: FontAxis) =>
    added.find(({ name, tag }) => name === axis.name || tag === axis.tag)
  const unread = file.axes.axes.filter(
    (axis) => !known.some(({ inFile }) => inFile === axis) && !findAdded(axis)
  )

  const place = (item: FontSource): FontSource => {
    const inFile = fileById.get(item.id)
    const before = oldById.get(item.id)
    const location: Record<string, number> = {}
    for (const { name, defaultValue } of unread) {
      location[name] = inFile?.location[name] ?? defaultValue
    }
    for (const { name } of added) {
      if (name in item.location) location[name] = item.location[name]
    }
    for (const { field, own, inFile: axis, isUsed, name } of known) {
      const value = own && item.location[own.name]
      if (!name || !isUsed) continue
      const isUntouched =
        value === undefined || value === before?.location[field.name]
      const placed =
        axis && inFile && isUntouched ? inFile.location[axis.name] : value
      if (placed !== undefined) location[name] = placed
    }
    const isLabel =
      before && item.name === getMasterName(before.raw, before.location)
    const name = isLabel && inFile ? inFile.name : item.name
    return { ...item, location, name }
  }
  const placed = Object.fromEntries(
    Object.entries(fontData.sources ?? {}).map(([key, item]) => [
      key,
      place(item),
    ])
  )

  const mergeAxis = (
    { field, own, name }: (typeof known)[number],
    axis?: FontAxis
  ): FontAxis => {
    const values = old.locations.map((location) => location[field.name])
    const min = Math.min(...values)
    const max = Math.max(...values)
    const before = { minValue: min, defaultValue: values[0], maxValue: max }
    const range = RANGE_KEYS.map((key) => [
      key,
      axis && own![key] === before[key] ? axis[key] : own![key],
    ])
    return {
      ...own!,
      name: name!,
      label: own!.label === own!.name ? name! : own!.label,
      tag: axis && own!.tag === field.tag ? axis.tag : own!.tag,
      ...Object.fromEntries(range),
    }
  }
  const isLeft = ({ own, isUsed }: (typeof known)[number]) => own && isUsed
  const fileAxes = file.axes.axes.flatMap((axis) => {
    if (unread.includes(axis)) return [axis]
    const entry = known.find(({ inFile }) => inFile === axis)
    if (!entry) return findAdded(axis) ?? []
    return isLeft(entry) ? [mergeAxis(entry, axis)] : []
  })
  const ownAxes = known
    .filter((entry) => !entry.inFile && isLeft(entry))
    .map((entry) => mergeAxis(entry))
  return {
    fontData: {
      ...fontData,
      sources: placed,
      axes: {
        mappings: [],
        ...fontData.axes,
        axes: [...new Set([...fileAxes, ...ownAxes, ...added])],
      },
    },
    renamed,
  }
}
