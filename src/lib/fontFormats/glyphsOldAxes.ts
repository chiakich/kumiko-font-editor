import {
  G2_AXIS_FIELDS,
  type AxisNames,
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
import type { FontData, FontSource } from '@/domain'

type Raw = Record<string, unknown>

interface OldAxesInput {
  fontData: FontData
  raws: Raw[]
  customParameters: unknown
  source: { formatVersion: GlyphsVersion; fields: Raw } | undefined
}

export interface FileAxes {
  fontData: FontData
  // From what the project calls an axis to what the file calls it.
  renamed: Record<string, string>
}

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

// What the file says, for projects that still have what was read then.
export const readAxesOfOldProject = ({
  fontData,
  raws,
  customParameters,
  source,
}: OldAxesInput): FileAxes => {
  const unchanged = { fontData, renamed: {} }
  const axes = fontData.axes?.axes ?? []
  const sources = Object.values(fontData.sources ?? {})
  if (!source || raws.length === 0) return unchanged

  const old = readOldLocations(raws)
  const oldById = new Map(
    raws.map((raw, index) => [
      getGlyphsMasterId(raw, index),
      { raw, location: old.locations[index] },
    ])
  )
  const isOldReading =
    axes.length === old.fields.length &&
    old.fields.every(
      ({ name, tag }, index) =>
        axes[index].name === name &&
        axes[index].tag === tag &&
        !axes[index].mapping?.length
    ) &&
    sources.some(({ id }) => oldById.has(id)) &&
    sources.every(({ id, location }) => {
      const before = oldById.get(id)?.location
      return (
        !before ||
        old.fields.every(({ name }) => location[name] === before[name])
      )
    })
  if (!isOldReading) return unchanged

  const file = readGlyphsDesignspace({
    ...source.fields,
    '.formatVersion': source.formatVersion,
    customParameters,
    fontMaster: raws,
  } as GlyphsDocument)
  const positions: AxisNames =
    source.formatVersion === 2
      ? file.axisNames
      : G2_AXIS_FIELDS.map(
          ({ tag }) =>
            file.axes.axes.find((axis) => axis.tag === tag)?.name ?? null
        )
  const renamed = Object.fromEntries(
    old.fields.flatMap((field) => {
      const name = positions[G2_AXIS_FIELDS.indexOf(field)]
      return name ? [[field.name, name]] : []
    })
  )
  const rename = (location: Record<string, number>) =>
    renameAxes(location, renamed)
  const fileById = new Map(file.masters.map((master) => [master.id, master]))
  const added = sources.filter(({ id }) => !fileById.has(id))
  // Where a master was added is only known on the axes of the project.
  if (
    added.some(({ location }) =>
      Object.keys(location).some((name) => !renamed[name])
    )
  ) {
    return unchanged
  }

  const place = (item: FontSource): FontSource => {
    const inFile = fileById.get(item.id)
    const before = oldById.get(item.id)
    if (!inFile || !before) return { ...item, location: rename(item.location) }
    const isLabel = item.name === getMasterName(before.raw, before.location)
    return {
      ...item,
      location: inFile.location,
      name: isLabel ? inFile.name : item.name,
    }
  }
  const placed = Object.fromEntries(
    Object.entries(fontData.sources ?? {}).map(([key, item]) => [
      key,
      place(item),
    ])
  )
  const fileAxes = file.axes.axes.map((axis) => {
    const values = Object.values(placed).map(
      ({ location }) => location[axis.name] ?? axis.defaultValue
    )
    return {
      ...axis,
      minValue: Math.min(axis.minValue, ...values),
      maxValue: Math.max(axis.maxValue, ...values),
    }
  })
  return {
    fontData: {
      ...fontData,
      sources: placed,
      axes: { mappings: [], ...fontData.axes, axes: fileAxes },
    },
    renamed,
  }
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
