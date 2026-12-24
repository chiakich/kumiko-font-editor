import { setSetInColumns } from '@/lib/preferences/writingDirection'
import { findVerticalAlternate } from '@/lib/openTypeFeatures/verticalAlternates'
import { getGlyphUnicodeChar } from '@/lib/glyph/glyphUnicode'
import { buildGlyphIdByCharacter } from '@/features/editor/canvas/workspace/layout/textInput'
import { useStore } from '@/store'

// Opens the glyph that the column shows, in place of the one that was typed.
export const openInColumn = (index: number, shownGlyphId: string) => {
  const state = useStore.getState()
  if (state.editorGlyphIds[index] === shownGlyphId) {
    state.setEditorActiveGlyphIndex(index)
    return
  }
  state.setEditorTextState(
    state.editorText,
    state.editorGlyphIds.with(index, shownGlyphId),
    state.editorTextCursorIndex,
    index
  )
}

const restoreTypedGlyphs = () => {
  const state = useStore.getState()
  const { fontData, editorGlyphIds } = state
  const characters = [...state.editorText]
  // Glyphs without a character leave no trace in the text.
  if (characters.length !== editorGlyphIds.length) return
  let idByCharacter: Map<string, string> | null = null
  const restored = editorGlyphIds.map((glyphId, index) => {
    const character = characters[index]
    if (getGlyphUnicodeChar(fontData?.glyphs[glyphId]) === character) {
      return glyphId
    }
    idByCharacter ??= buildGlyphIdByCharacter(fontData)
    const typed = idByCharacter.get(character)
    return typed && findVerticalAlternate(fontData, typed) === glyphId
      ? typed
      : glyphId
  })
  if (restored.some((glyphId, index) => glyphId !== editorGlyphIds[index])) {
    state.setEditorTextState(
      state.editorText,
      restored,
      state.editorTextCursorIndex,
      state.editorActiveGlyphIndex
    )
  }
}

export const switchWritingDirection = (isInColumn: boolean) => {
  if (!isInColumn) restoreTypedGlyphs()
  setSetInColumns(useStore.getState().projectId, isInColumn)
}
