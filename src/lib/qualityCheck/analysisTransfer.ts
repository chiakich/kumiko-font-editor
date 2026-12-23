import type { PopulationAnalysis } from '@/lib/qualityCheck/populationAnalysis'
import type { RadarAnalysis } from '@/lib/qualityCheck/qualityRadar'

const MAP_FIELDS = [
  'partLayoutsByCharacter',
  'partSpacingBaselineByGlyphId',
  'samePartGroups',
  'evaluationByGlyphId',
] as const satisfies Array<keyof RadarAnalysis>

type Field = (typeof MAP_FIELDS)[number] | 'residuals' | 'windows'
type Entries = ReadonlyMap<string, unknown>

export interface AnalysisPart {
  field: Field
  entries: Array<[string, unknown]>
  removedKeys: string[]
}

const ENTRIES_PER_PART: Partial<Record<Field, number>> = { windows: 25 }
const DEFAULT_ENTRIES_PER_PART = 1000
const NO_ENTRIES: Entries = new Map()

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' &&
  value !== null &&
  Object.getPrototypeOf(value) === Object.prototype

const isSame = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) {
    return true
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => isSame(item, b[i]))
  }
  if (a instanceof Map && b instanceof Map) {
    return isSame([...a], [...b])
  }
  if (!isPlainObject(a) || !isPlainObject(b)) {
    return false
  }
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => key in b && isSame(a[key], b[key]))
  )
}

const listEntries = ({ referenceData, strata, ...radar }: RadarAnalysis) =>
  new Map<Field, Entries>([
    ...MAP_FIELDS.map((field) => [field, radar[field]] as const),
    ['windows', new Map(Object.entries(strata.windows))],
    ...(referenceData
      ? [
          [
            'residuals',
            new Map(Object.entries(referenceData.residualsByCharacter)),
          ] as const,
        ]
      : []),
  ])

// An edit changes few of the results for a font, and the page takes many frames
// to read them all, so only those that changed are sent.
export const createAnalysisSender = () => {
  const sent = new Map<Field, Entries>()

  return (
    analysis: PopulationAnalysis
  ): { frame: PopulationAnalysis; parts: AnalysisPart[] } => {
    const { radar } = analysis
    if (!radar) {
      return { frame: analysis, parts: [] }
    }
    const parts: AnalysisPart[] = []
    for (const [field, entries] of listEntries(radar)) {
      const known = sent.get(field) ?? NO_ENTRIES
      const changed = [...entries].filter(
        ([key, value]) => !known.has(key) || !isSame(known.get(key), value)
      )
      const removedKeys = [...known.keys()].filter((key) => !entries.has(key))
      if (removedKeys.length > 0) {
        parts.push({ field, entries: [], removedKeys })
      }
      const size = ENTRIES_PER_PART[field] ?? DEFAULT_ENTRIES_PER_PART
      for (let index = 0; index < changed.length; index += size) {
        parts.push({
          field,
          entries: changed.slice(index, index + size),
          removedKeys: [],
        })
      }
      sent.set(field, entries)
    }
    return {
      frame: {
        ...analysis,
        radar: {
          ...radar,
          partLayoutsByCharacter: new Map(),
          partSpacingBaselineByGlyphId: new Map(),
          samePartGroups: new Map(),
          evaluationByGlyphId: new Map(),
          referenceData: radar.referenceData && {
            ...radar.referenceData,
            residualsByCharacter: {},
          },
          strata: { ...radar.strata, windows: [] },
        },
      },
      parts,
    }
  }
}

export const createAnalysisReceiver = () => {
  const held = new Map<Field, Map<string, unknown>>()
  // Earlier analyses still use what they were given.
  const ownFields = new Set<Field>()
  const listHeld = (field: Field) => held.get(field) ?? new Map()

  return {
    addPart({ field, entries, removedKeys }: AnalysisPart) {
      if (!ownFields.has(field)) {
        ownFields.add(field)
        held.set(field, new Map(held.get(field)))
      }
      const map = held.get(field)!
      removedKeys.forEach((key) => map.delete(key))
      entries.forEach(([key, value]) => map.set(key, value))
    },
    finish(frame: PopulationAnalysis): PopulationAnalysis {
      ownFields.clear()
      const { radar } = frame
      if (!radar) {
        return frame
      }
      const windows = listHeld('windows')
      return {
        ...frame,
        radar: {
          ...radar,
          ...Object.fromEntries(
            MAP_FIELDS.map((field) => [field, listHeld(field)])
          ),
          referenceData: radar.referenceData && {
            ...radar.referenceData,
            residualsByCharacter: Object.fromEntries(listHeld('residuals')),
          },
          strata: {
            ...radar.strata,
            windows: Array.from({ length: windows.size }, (_, index) =>
              windows.get(`${index}`)
            ),
          },
        },
      }
    },
  }
}
