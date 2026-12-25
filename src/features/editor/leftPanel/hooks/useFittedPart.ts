import { useEffect, useMemo, useState } from 'react'
import { activeLayer, type GlyphData } from '@/domain'
import type { PartSource } from '@/features/editor/leftPanel/hooks/usePartForms'
import { createSourceFitter } from '@/features/editor/leftPanel/utils/fitSource'
import type { PartSlot } from '@/lib/components/radicalForms'
import { useFitsParts } from '@/lib/preferences/fitPartsPreference'
import { useKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { useStore } from '@/store'

// Edits come faster than a part can be fitted to them.
const SETTLE_MS = 200

const useSettled = <T>(value: T, key: unknown) => {
  const [settled, setSettled] = useState({ value, key })
  useEffect(() => {
    if (settled.value === value && settled.key === key) return
    const timer = setTimeout(() => setSettled({ value, key }), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [key, settled, value])
  return settled.key === key ? settled.value : value
}

interface FittedPartInput {
  glyph: GlyphData | null
  slot: PartSlot | null
  // All that show how the font draws the part.
  evidence: PartSource[]
  // Those to choose from. None where nothing is to be fitted.
  sources: PartSource[]
  // Null for the best one.
  sourceId: string | null
}

// The chosen part in the size and weight of its place.
export const useFittedPart = ({
  glyph: currentGlyph,
  slot,
  evidence,
  sources: currentSources,
  sourceId,
}: FittedPartInput) => {
  const isOn = useFitsParts()
  const keepsMastersAlike = useKeepsMastersAlike()
  const current = useMemo(
    () => ({ glyph: currentGlyph, sources: currentSources }),
    [currentGlyph, currentSources]
  )
  const { glyph, sources } = useSettled(current, evidence)
  const isActive = isOn && currentSources.length > 0
  const fitter = useMemo(() => {
    const { fontData } = useStore.getState()
    return isActive && fontData && glyph && slot
      ? createSourceFitter({
          fontData,
          glyph,
          layer: activeLayer(glyph),
          slot,
          sources: evidence,
          keepsMastersAlike,
        })
      : null
  }, [evidence, glyph, isActive, keepsMastersAlike, slot])
  const fitted = useMemo(() => {
    if (!fitter) return null
    if (sourceId === null) return fitter.fitBest(sources)
    const source = sources.find((other) => other.glyphId === sourceId)
    return source ? fitter.fitSource(source) : null
  }, [fitter, sourceId, sources])

  return { isOn, fitted }
}
