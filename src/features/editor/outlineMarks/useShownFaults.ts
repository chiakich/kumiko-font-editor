import { useMemo } from 'react'
import { getGlyphLayer } from '@/domain/glyphLayer'
import { useFaultHabits } from '@/features/common/qualityCheck/hooks/useFaultHabits'
import { useOutlineMarksStore } from '@/features/common/qualityCheck/outlineMarksStore'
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
import { canBeHabit } from '@/lib/qualityCheck/faultHabits'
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
export const useOutlineFaults = (glyphId: string | null) => {
  const faults = useStore((state) => findFaults(state, glyphId))
  const dismissed = useQualityDismissals()[glyphId ?? '']
  const isDrawing = useOutlineMarksStore((state) => state.isDrawing)
  const kept = useMemo(() => {
    const left = withoutDismissedFaults(faults, dismissed)
    return isDrawing
      ? left.filter(({ kind }) => kind !== 'open' && kind !== 'scrap')
      : left
  }, [dismissed, faults, isDrawing])
  const doubtful = kept.filter(canBeHabit)
  const { habits, isCounting, markedKinds, quietKinds } = useFaultHabits(
    doubtful.length > 0
  )
  return {
    shown: useMemo(() => withoutHabits(kept, quietKinds), [kept, quietKinds]),
    isCounting,
    // What this glyph has in common with many others.
    habits: habits.filter((habit) =>
      doubtful.some(({ kind }) => kind === habit.kind)
    ),
    markedKinds,
  }
}

export const useShownFaults = (glyphId: string | null): OutlineFault[] =>
  useOutlineFaults(glyphId).shown
