import { useMemo, type ReactNode } from 'react'
import {
  WeightFieldsContext,
  WeightOfferContext,
  type ShownOffer,
} from '@/features/editor/partWeight/partWeightContext'
import { usePartWeight } from '@/features/editor/partWeight/usePartWeight'
import { useEditedGlyphId } from '@/features/editor/windows/useAdjacentGlyphs'
import { isInterpolatedGlyphLocation } from '@/font/designspaceLocation'
import { useStore } from '@/store'

// The canvas and the windows show the weight of the same part.
export function PartWeightProvider({ children }: { children: ReactNode }) {
  const glyphId = useEditedGlyphId()
  const glyph = useStore((state) => {
    const edited = glyphId ? state.fontData?.glyphs[glyphId] : null
    return edited &&
      !state.isDesignspaceScrubbing &&
      !isInterpolatedGlyphLocation(state.fontData, edited, state.editLocation)
      ? edited
      : null
  })
  const selectedNodeIds = useStore((state) => state.selectedNodeIds)
  const { fields, weight, offer, match } = usePartWeight(glyph, selectedNodeIds)

  const kind = offer?.kind
  const from = offer?.from
  const { x, y } = offer?.kind === 'change' ? offer.target : {}
  const isThin = weight !== null && x !== undefined && x > weight.x
  const shown = useMemo((): ShownOffer | null => {
    if (!kind || !from) return null
    return kind === 'close'
      ? { kind, from }
      : { kind, from, target: { x, y }, isThin, match }
  }, [from, isThin, kind, match, x, y])

  return (
    <WeightFieldsContext value={fields}>
      <WeightOfferContext value={shown}>{children}</WeightOfferContext>
    </WeightFieldsContext>
  )
}
