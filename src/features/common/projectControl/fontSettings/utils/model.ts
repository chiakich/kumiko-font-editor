import { withMapEnds } from '@/font/designspaceLocation'
import { nameFirstMaster } from '@/font/firstMaster'
import { renameAxisKeys, type RenamedAxes } from '@/font/renameAxes'
import {
  defaultFontAxes,
  generalFontInfoFields,
  openTypeFontInfoSettings,
  type FontInfoGeneralKey,
} from '@/lib/fontFormats/fontInfoSettings'
import type {
  CrossAxisMapping,
  FontAxis,
  FontData,
  FontExportInstance,
  FontInfo,
  FontInfoCustomDataValue,
  FontProjectSettings,
  FontSource,
} from '@/domain'

export type FontInfoDraft = Record<FontInfoGeneralKey, string>
export type OpenTypeDraft = Record<string, string>
export type AxisDraft = FontAxis & { draftId: string }
// What each axis is called in a text of the dialog, by draft id.
export type AxisNames = Record<string, string>
export type SourceDraft = FontSource & { locationText: string }
export type ExportDraft = FontExportInstance & { locationText: string }

export const toDraftValue = (value: unknown) =>
  value === undefined || value === null ? '' : String(value)

export const toArrayDraftValue = (value: unknown) =>
  Array.isArray(value) ? value.join(', ') : toDraftValue(value)

export const parseInteger = (value: string) => {
  if (!value.trim()) return undefined
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) ? parsed : undefined
}

export const parseNumber = (value: string) => {
  if (!value.trim()) return undefined
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

const parseArrayValue = (value: string): number[] | string[] | undefined => {
  const parts = value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length === 0) return undefined
  const numbers = parts.map((part) => Number.parseInt(part, 10))
  return numbers.every(Number.isFinite) ? numbers : parts
}

export const stringifyJson = (value: unknown) =>
  JSON.stringify(value ?? {}, null, 2)

export const parseJsonRecord = (value: string): Record<string, unknown> => {
  if (!value.trim()) return {}
  try {
    const parsed = JSON.parse(value) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

export const parseJsonArray = <T>(value: string): T[] => {
  try {
    const parsed = JSON.parse(value.trim() || '[]') as unknown
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

export const parseLocation = (value: string): Record<string, number> =>
  Object.fromEntries(
    Object.entries(parseJsonRecord(value)).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === 'number' && Number.isFinite(entry[1])
    )
  )

export const toFontInfoDraft = (
  fontInfo: FontInfo | undefined
): FontInfoDraft =>
  Object.fromEntries(
    generalFontInfoFields.map((field) => [
      field.key,
      toDraftValue(fontInfo?.[field.key]),
    ])
  ) as FontInfoDraft

export const toOpenTypeDraft = (
  fontInfo: FontInfo | undefined
): OpenTypeDraft =>
  Object.fromEntries(
    openTypeFontInfoSettings.map((setting) => [
      setting.key,
      toArrayDraftValue(fontInfo?.customData?.[setting.key]),
    ])
  )

export const toSourceDrafts = (fontData: FontData | null): SourceDraft[] =>
  Object.values({
    ...fontData?.sources,
    ...nameFirstMaster(fontData ?? {}, Object.values(fontData?.glyphs ?? {}))
      .sources,
  }).map((source) => ({
    ...source,
    locationText: stringifyJson(source.location),
  }))

export const toExportDrafts = (fontData: FontData | null): ExportDraft[] =>
  (fontData?.exportInstances ?? []).map((instance) => ({
    ...instance,
    locationText: stringifyJson(instance.location),
  }))

export const toAxisDrafts = (axes: FontAxis[]): AxisDraft[] =>
  axes.map((axis, index) => ({ ...axis, draftId: `axis-${index}` }))

const RANGE_KEYS = ['minValue', 'defaultValue', 'maxValue'] as const

export const toFontAxes = (
  drafts: AxisDraft[],
  initial: AxisDraft[]
): FontAxis[] =>
  drafts.map((draft) => {
    const { draftId, ...axis } = draft
    const before = initial.find((item) => item.draftId === draftId)
    // Any other edit must not touch the map, or it would count as one of it.
    return before && RANGE_KEYS.some((key) => axis[key] !== before[key])
      ? withMapEnds(axis)
      : axis
  })

const axisPresets = [
  ['weight', 'wght', 'Weight', 100, 400, 900],
  ['width', 'wdth', 'Width', 50, 100, 200],
  ['slant', 'slnt', 'Slant', -15, 0, 0],
  ['optical size', 'opsz', 'Optical Size', 8, 14, 144],
  ['italic', 'ital', 'Italic', 0, 0, 1],
] as const

const makeCustomAxisPreset = (axes: FontAxis[]) => {
  const getTag = (number: number) => `AX${String(number).padStart(2, '0')}`
  let number = 1
  while (
    axes.some(
      ({ name, tag }) => tag === getTag(number) || name === `axis ${number}`
    )
  )
    number += 1
  const tag = getTag(number)
  return [`axis ${number}`, tag, `Axis ${number}`, 0, 0, 100] as const
}

export const getNextAxis = (axes: FontAxis[]): FontAxis => {
  const [name, tag, label, minValue, defaultValue, maxValue] =
    axisPresets.find(
      (preset) =>
        !axes.some(
          (axis) =>
            axis.tag === preset[1] || axis.name.toLowerCase() === preset[0]
        )
    ) ?? makeCustomAxisPreset(axes)
  return { name, tag, label, minValue, defaultValue, maxValue }
}

export const listAxisNames = (axes: AxisDraft[]): AxisNames =>
  Object.fromEntries(axes.map(({ draftId, name }) => [draftId, name]))

const isUnique = (name: string, all: string[]) =>
  all.filter((item) => item === name).length === 1

// A name that two axes share does not tell which of them a value belongs to,
// so a value keeps its former name until the new one is unique.
export const listRenamedAxes = (
  names: AxisNames,
  axes: AxisDraft[]
): RenamedAxes => {
  const nameOf = ({ draftId, name }: AxisDraft) => names[draftId] ?? name
  // An axis that was just added has no former name.
  const former = axes.flatMap(({ draftId }) => names[draftId] ?? [])
  let renamed = axes.filter(
    (axis) =>
      axis.name.trim() &&
      axis.name !== nameOf(axis) &&
      isUnique(nameOf(axis), former)
  )
  for (;;) {
    const used = axes.map((axis) =>
      renamed.includes(axis) ? axis.name : nameOf(axis)
    )
    const possible = renamed.filter(({ name }) => isUnique(name, used))
    if (possible.length === renamed.length) break
    renamed = possible
  }
  return Object.fromEntries(renamed.map((axis) => [nameOf(axis), axis.name]))
}

export const updateAxisNames = (
  names: AxisNames,
  axes: AxisDraft[]
): AxisNames => {
  const renamed = listRenamedAxes(names, axes)
  const known = axes.flatMap(({ draftId }) => {
    const former = names[draftId]
    return former === undefined
      ? []
      : [[draftId, renamed[former] ?? former] as const]
  })
  const used = [...known.map(([, name]) => name), ...axes.map((a) => a.name)]
  return Object.fromEntries([
    ...known,
    // Values under a name in use belong to the axis that had it first.
    ...axes.flatMap(({ draftId, name }) =>
      names[draftId] === undefined && isUnique(name, used)
        ? [[draftId, name]]
        : []
    ),
  ])
}

export const renameDraftLocations = <
  T extends { location: Record<string, number>; locationText: string },
>(
  drafts: T[],
  renamed: RenamedAxes
): T[] =>
  drafts.map((draft) => {
    const before = parseLocation(draft.locationText)
    if (!Object.keys(before).some((name) => Object.hasOwn(renamed, name))) {
      return draft
    }
    const location = renameAxisKeys(before, renamed)
    return { ...draft, location, locationText: stringifyJson(location) }
  })

export const renameMappingsText = (text: string, renamed: RenamedAxes) => {
  const mappings = parseJsonArray<CrossAxisMapping>(text)
  if (mappings.length === 0 || Object.keys(renamed).length === 0) return text
  return stringifyJson(
    mappings.map((mapping) => ({
      ...mapping,
      inputLocation: renameAxisKeys(mapping.inputLocation ?? {}, renamed),
      outputLocation: renameAxisKeys(mapping.outputLocation ?? {}, renamed),
    }))
  )
}

export const makeId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

export const getInitialSettings = (
  fontData: FontData | null
): FontProjectSettings => ({
  fontType:
    fontData?.settings?.fontType ??
    ((fontData?.axes ?? defaultFontAxes).axes.length > 0
      ? 'variable'
      : 'static'),
  outlineType: fontData?.settings?.outlineType ?? 'cubic',
  customParameters: fontData?.settings?.customParameters ?? {},
  notes: fontData?.settings?.notes ?? '',
  supplementalText: fontData?.settings?.supplementalText ?? '',
})

export const buildFontInfoFromDrafts = (
  baseFontInfo: FontInfo | undefined,
  generalDraft: FontInfoDraft,
  openTypeDraft: OpenTypeDraft,
  localizedNames: Record<string, Record<string, string>>
): FontInfo => {
  const nextFontInfo: FontInfo = {
    localizedNames,
    openTypeNameRecords: baseFontInfo?.openTypeNameRecords,
    customData: { ...(baseFontInfo?.customData ?? {}) },
  }

  for (const field of generalFontInfoFields) {
    const value = generalDraft[field.key]
    if (field.type === 'number') {
      const parsed = parseInteger(value)
      if (parsed !== undefined) {
        ;(nextFontInfo as unknown as Record<string, unknown>)[field.key] =
          parsed
      }
    } else if (value.trim()) {
      ;(nextFontInfo as unknown as Record<string, unknown>)[field.key] =
        value.trim()
    }
  }

  for (const setting of openTypeFontInfoSettings) {
    const value = openTypeDraft[setting.key] ?? ''
    const parsed: FontInfoCustomDataValue | undefined =
      setting.type === 'number'
        ? parseNumber(value)
        : setting.type === 'array'
          ? parseArrayValue(value)
          : value.trim() || undefined

    if (parsed === undefined) {
      delete nextFontInfo.customData[setting.key]
    } else {
      nextFontInfo.customData[setting.key] = parsed
    }
  }

  return nextFontInfo
}
