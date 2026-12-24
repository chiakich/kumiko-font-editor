import type { FontData, GlyphData } from '@/domain'
import { getGlyphLayer } from '@/domain/glyphLayer'
import { listAlikeMasters } from '@/font/alikeMasters'
import type { GlyphDismissals } from '@/lib/qualityCheck/qualityDismissals'
import {
  listOutlineFaults,
  type OutlineFault,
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
