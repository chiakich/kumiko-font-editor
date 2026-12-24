import type { FontData, GlyphData, GlyphLayerData, PathData } from '@/domain'
import { getGlyphLayer } from '@/domain/glyphLayer'
import { listAlikeMasters } from '@/font/alikeMasters'
import type { GlyphDismissals } from '@/lib/qualityCheck/qualityDismissals'
import { planOutlineFix } from '@/lib/qualityCheck/fixOutline'
import {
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
  const faults =
    alone.length === 0
      ? NONE
      : listOutlineFaults(
          layer.paths,
          listAlikeMasters(fontData, glyph, layer).map(({ paths }) => paths),
          unitsPerEm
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
  if (!fontData || !glyph || !layer) return null
  const layers = isOnlyHere
    ? [layer]
    : [layer, ...listAlikeMasters(fontData, glyph, layer)]
  return (
    planOutlineFix(layers, fault, fontData.unitsPerEm ?? 1000)?.map(
      (paths, index) => ({ layer: layers[index]!, paths })
    ) ?? null
  )
}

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
