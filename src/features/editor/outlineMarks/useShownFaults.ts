import { useMemo } from 'react'
import { getGlyphLayer } from '@/domain/glyphLayer'
import {
  useFaultHabits,
  useOutlineMarksStore,
} from '@/features/common/qualityCheck/outlineMarksStore'
import { useQualityDismissals } from '@/features/common/qualityCheck/hooks/useQualityDismissals'
import {
  findSourceIdAtLocation,
  getShownLayer,
  isInterpolatedGlyphLocation,
} from '@/font/designspaceLocation'
import {
  listGlyphFaults,
  withoutDismissedFaults,
  withoutHabits,
} from '@/lib/qualityCheck/glyphFaults'
import type { OutlineFault } from '@/lib/qualityCheck/outlineFaults'
import { useStore, type GlobalState } from '@/store'

const NONE: OutlineFault[] = []

const findFaults = (state: GlobalState, glyphId: string | null) => {
  const { activeMasterId, editLocation, fontData, selectedLayerId } = state
  const glyph = glyphId ? fontData?.glyphs[glyphId] : null
  if (
    !fontData ||
    !glyph ||
    state.isDesignspaceScrubbing ||
    isInterpolatedGlyphLocation(fontData, glyph, editLocation)
  ) {
    return NONE
  }
  const shown = getShownLayer(
    glyph,
    selectedLayerId,
    findSourceIdAtLocation(fontData, editLocation, activeMasterId)
  )
  return shown && shown === getGlyphLayer(glyph, null)
    ? listGlyphFaults(fontData, glyph)
    : NONE
}

// The canvas and the card beside it show the same.
export const useShownFaults = (glyphId: string | null): OutlineFault[] => {
  const faults = useStore((state) => findFaults(state, glyphId))
  const dismissed = useQualityDismissals()[glyphId ?? '']
  const habits = useFaultHabits()
  const isDrawing = useOutlineMarksStore((state) => state.isDrawing)
  return useMemo(() => {
    const kept = withoutHabits(
      withoutDismissedFaults(faults, dismissed),
      habits
    )
    return isDrawing
      ? kept.filter(({ kind }) => kind !== 'open' && kind !== 'scrap')
      : kept
  }, [dismissed, faults, habits, isDrawing])
}
