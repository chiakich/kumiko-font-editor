import { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useOverviewSections } from '@/features/common/overviewSections/useOverviewSections'
import {
  getUnfinished,
  useUnfinished,
  type Unfinished,
} from '@/features/common/unfinished/unfinishedStore'
import { extendWalk, findNext } from '@/features/editor/windows/walk'
import { announceOpening } from '@/features/editor/windows/windowStore'
import { isEmptyGlyphToEdit } from '@/lib/glyph/glyphBlankness'
import {
  getGlyphDisplayCharacter,
  sortGlyphsByCodePoint,
  TODO_FILTER_ID,
  TODO_NODE_ID,
} from '@/lib/glyph/glyphOverview'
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

const isTodo = (unfinished: Unfinished) => (glyph: GlyphData) =>
  unfinished.has(glyph.id) || isEmptyGlyphToEdit(glyph)

const listTodo = (unfinished: Unfinished) => {
  const { fontData } = useStore.getState()
  return sortGlyphsByCodePoint(
    Object.values(fontData?.glyphs ?? {}).filter(isTodo(unfinished))
  )
}

// The neighbours in the part of the overview that was looked at.
export const useAdjacentGlyphs = (glyphId: string | null) => {
  const sectionId = useStore((state) => state.overviewSectionId)
  const { activeSection } = useOverviewSections({
    filteredGlyphList: useStore((state) => state.filteredGlyphList),
    glyphEditTimes: useStore((state) => state.glyphEditTimes),
    overviewCustomFilters: useStore((state) => state.overviewCustomFilters),
    selectedSectionId: sectionId,
    onSelectedSectionChange: useStore((state) => state.setOverviewSectionId),
  })
  const unfinished = useUnfinished()
  const isTodoList = activeSection.id === TODO_NODE_ID
  const list = useMemo(
    () => activeSection.glyphs.map(({ id }) => id),
    [activeSection.glyphs]
  )
  const [walk, setWalk] = useState({ sectionId, ids: list })
  const ids =
    isTodoList && walk.sectionId === sectionId
      ? extendWalk(walk.ids, list)
      : list
  if (isTodoList && (walk.sectionId !== sectionId || walk.ids !== ids)) {
    setWalk({ sectionId, ids })
  }

  const index = useMemo(
    () => (glyphId ? ids.indexOf(glyphId) : -1),
    [glyphId, ids]
  )
  return useStore(
    useShallow(({ fontData }) => {
      const glyphs = fontData?.glyphs ?? {}
      const nextId = isTodoList
        ? findNext(ids, glyphId, glyphs, isTodo(unfinished))
        : index < 0
          ? null
          : ids[index + 1]
      return {
        previous: glyphs[ids[index - 1] ?? ''] ?? null,
        next: glyphs[nextId ?? ''] ?? null,
      }
    })
  )
}

// How many are left to do, or null where they cannot be listed.
export const useTodoCount = (glyphId: string | null) => {
  const unfinished = useUnfinished()
  const hasTodoList = useStore((state) =>
    state.overviewCustomFilters.some(({ id }) => id === TODO_FILTER_ID)
  )
  // Counted again only when this one is done, not on every edit.
  const isLeft = useStore(({ fontData }) => {
    const glyph = glyphId ? fontData?.glyphs[glyphId] : undefined
    return glyph ? isTodo(unfinished)(glyph) : null
  })
  return useMemo(
    () => (hasTodoList && isLeft !== null ? listTodo(unfinished).length : null),
    [hasTodoList, isLeft, unfinished]
  )
}

export const goThrough = (sectionId: string) => {
  const state = useStore.getState()
  if (state.overviewSectionId === sectionId) return
  state.setOverviewGridState(null)
  state.setOverviewTopGlyphId(null)
  state.setSearchQuery('')
  state.setOverviewSectionId(sectionId)
  if (sectionId !== TODO_NODE_ID) return
  const { selectedGlyphId, fontData } = state
  const todo = listTodo(getUnfinished())
  if (todo.some(({ id }) => id === selectedGlyphId)) return
  const glyphs = fontData?.glyphs ?? {}
  const nextId = findNext(
    todo.map(({ id }) => id),
    selectedGlyphId,
    glyphs,
    () => true
  )
  if (nextId) openGlyph(glyphs[nextId]!)
}
