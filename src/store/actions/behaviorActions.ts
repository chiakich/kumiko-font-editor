import type { StateCreator } from 'zustand'
import type { GlyphData } from '@/domain'
import {
  canCommitAnchorBehavior,
  deleteAnchorBehavior,
  upsertAnchorBehavior,
  type AnchorBehaviorDraft,
} from '@/lib/openTypeFeatures'
import { syncFilteredGlyphList } from '@/store/glyphSearch'
import type { GlobalState } from '@/store/types'
import {
  markGlyphAdded,
  markGlyphDirty,
  markProjectDirty,
} from '@/store/dirtyState'

type ImmerSet = Parameters<
  StateCreator<GlobalState, [['zustand/immer', never]], []>
>[0]

export const buildBehaviorActions = (set: ImmerSet) => ({
  // For glyphs made for a rule, so the current selection stays.
  insertGlyph: (glyph: GlyphData) =>
    set((state) => {
      if (!state.fontData || state.fontData.glyphs[glyph.id]) return
      state.fontData.glyphOrder ??= Object.keys(state.fontData.glyphs)
      state.fontData.glyphs[glyph.id] = glyph
      if (!state.fontData.glyphOrder.includes(glyph.id)) {
        state.fontData.glyphOrder.push(glyph.id)
      }
      markGlyphAdded(state, glyph.id)
      syncFilteredGlyphList(state)
    }),

  upsertAnchorBehavior: (draft: AnchorBehaviorDraft) =>
    set((state) => {
      if (!state.fontData) return
      if (!canCommitAnchorBehavior(draft)) return

      state.fontData = upsertAnchorBehavior(state.fontData, draft)
      markGlyphDirty(state, draft.glyphId)
      markProjectDirty(state)
    }),

  deleteAnchorBehavior: (glyphId: string, anchorId: string) =>
    set((state) => {
      if (!state.fontData) return

      state.fontData = deleteAnchorBehavior(state.fontData, glyphId, anchorId)
      markGlyphDirty(state, glyphId)
      markProjectDirty(state)
    }),
})
