import { useMemo } from 'react'
import { useOverviewSections } from '@/features/common/overviewSections/useOverviewSections'
import { announceOpening } from '@/features/editor/windows/windowStore'
import { getGlyphDisplayCharacter } from '@/lib/glyph/glyphOverview'
import { useStore } from '@/store'
import type { GlyphData } from '@/domain'

export const useEditedGlyphId = () =>
  useStore(
    (state) =>
      state.editorGlyphIds[state.editorActiveGlyphIndex] ??
      state.selectedGlyphId ??
      null
  )

export const openGlyph = (glyph: GlyphData) => {
  useStore
    .getState()
    .setEditorTextState(getGlyphDisplayCharacter(glyph) ?? '', [glyph.id], 1, 0)
  announceOpening()
}

// The neighbours in the part of the overview that was looked at.
export const useAdjacentGlyphs = (glyphId: string | null) => {
  const { activeSection } = useOverviewSections({
    filteredGlyphList: useStore((state) => state.filteredGlyphList),
    glyphEditTimes: useStore((state) => state.glyphEditTimes),
    overviewCustomFilters: useStore((state) => state.overviewCustomFilters),
    selectedSectionId: useStore((state) => state.overviewSectionId),
    onSelectedSectionChange: useStore((state) => state.setOverviewSectionId),
  })
  return useMemo(() => {
    const index = activeSection.glyphs.findIndex(({ id }) => id === glyphId)
    return {
      previous: activeSection.glyphs[index - 1] ?? null,
      next: index < 0 ? null : (activeSection.glyphs[index + 1] ?? null),
    }
  }, [activeSection.glyphs, glyphId])
}
