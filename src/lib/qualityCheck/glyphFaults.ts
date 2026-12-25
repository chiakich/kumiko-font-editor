import type { FontData, GlyphData, GlyphLayerData, PathData } from '@/domain'
import { getGlyphLayer } from '@/domain/glyphLayer'
import { listAlikeMasters } from '@/font/alikeMasters'
import { isMeantOpen } from '@/lib/glyph/undrawnShapes'
import type { GlyphDismissals } from '@/lib/qualityCheck/qualityDismissals'
import { planOutlineFix } from '@/lib/qualityCheck/fixOutline'
import {
  findTurnedElsewhere,
  listOutlineFaults,
  type OutlineFault,
  type OutlineFaultKind,
} from '@/lib/qualityCheck/outlineFaults'

const NONE: OutlineFault[] = []

const known = new WeakMap<
  GlyphData,
  {
    axes: FontData['axes']
    sources: FontData['sources']
    faults: OutlineFault[]
  }
>()

// For glyphs out of the store, which never change.
export const listGlyphFaults = (
  fontData: FontData | null | undefined,
  glyph: GlyphData | null | undefined
): OutlineFault[] => {
  const layer = getGlyphLayer(glyph ?? undefined, null)
  if (!fontData || !glyph || !layer) return NONE
  const { axes, sources, unitsPerEm = 1000 } = fontData
  const before = known.get(glyph)
  if (before && before.axes === axes && before.sources === sources) {
    return before.faults
  }
  const alone = listOutlineFaults(layer.paths, [], unitsPerEm)
  const others =
    alone.length > 0 || layer.paths.length > 1
      ? listAlikeMasters(fontData, glyph, layer)
      : []
  const own =
    alone.length > 0
      ? listOutlineFaults(
          layer.paths,
          others.map(({ paths }) => paths),
          unitsPerEm
        )
      : NONE
  const ownIds = new Set(own.map(({ id }) => id))
  const elsewhere = findTurnedElsewhere(
    layer.paths,
    others.flatMap(({ associatedMasterId, id, paths, type = 'master' }) => {
      const masterId = associatedMasterId ?? id
      const master = type === 'master' ? sources?.[masterId] : null
      return master ? { id: masterId, name: master.name, paths } : []
    }),
    unitsPerEm
  ).filter(({ id }) => !ownIds.has(id))
  const meantOpen = new Set(
    layer.paths
      .filter((path) => !path.closed && isMeantOpen(glyph.name, path))
      .map(({ id }) => id)
  )
  const faults = [...own, ...elsewhere].filter(
    ({ kind, pathId }) => kind !== 'open' || !meantOpen.has(pathId)
  )
  known.set(glyph, { axes, sources, faults })
  return faults
}

// Null when there is no fix that is right in all masters it would change.
export const planGlyphFix = (
  fontData: FontData | null | undefined,
  glyph: GlyphData | null | undefined,
  fault: OutlineFault,
  { isOnlyHere = false } = {}
): Array<{ layer: GlyphLayerData; paths: PathData[] }> | null => {
  const layer = getGlyphLayer(glyph ?? undefined, null)
  if (!fontData || !glyph || !layer || fault.elsewhere) return null
  const layers = isOnlyHere
    ? [layer]
    : [layer, ...listAlikeMasters(fontData, glyph, layer)]
  return (
    planOutlineFix(layers, fault, fontData.unitsPerEm ?? 1000)?.map(
      (paths, index) => ({ layer: layers[index]!, paths })
    ) ?? null
  )
}

// By layer, the contours that must stay as they are.
export const touchesLocked = (
  plan: Array<{ layer: GlyphLayerData; paths: PathData[] }>,
  locks: Record<string, readonly string[]>
) =>
  plan.some(({ layer, paths }) =>
    layer.paths.some(
      (path) => locks[layer.id]?.includes(path.id) && !paths.includes(path)
    )
  )

export const withoutHabits = (
  faults: OutlineFault[],
  habits: OutlineFaultKind[]
) =>
  habits.length > 0 && faults.length > 0
    ? faults.filter(
        ({ isBlocking, kind }) => isBlocking || !habits.includes(kind)
      )
    : faults

const PREFIX = 'outline:'

export const faultDismissalKey = ({ kind, shape }: OutlineFault) =>
  `${PREFIX}${kind}:${shape}`

export const isFaultDismissal = (key: string) => key.startsWith(PREFIX)

// What keeps a glyph from being sent cannot be waved through.
export const withoutDismissedFaults = (
  faults: OutlineFault[],
  dismissed: GlyphDismissals | undefined
) =>
  dismissed && faults.length > 0
    ? faults.filter(
        (fault) =>
          fault.isBlocking || dismissed[faultDismissalKey(fault)] === undefined
      )
    : faults
