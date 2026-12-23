import { recomputeGlyphSidebearings } from '@/domain/glyphGeometry'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { getReviewFilter } from '@/lib/glyph/overviewCustomFilters'
import {
  isUnchangedSinceDraft,
  needsReview,
  withoutReviewMark,
  withReviewMark,
} from '@/lib/glyph/glyphReview'
import { saveAppOverviewCustomFilters } from '@/lib/preferences/appPreferences'
import { newGlyphLayerId } from '@/store/actions/glyphActions'
import { withNewIds } from '@/store/actions/pathActions'
import { markGlyphsAdded, markGlyphsDirty } from '@/store/dirtyState'
import { getDraftLayer } from '@/store/draftLayer'
import { createEmptyGlyph, createEmptyMasterLayer } from '@/store/emptyGlyph'
import { syncFilteredGlyphList } from '@/store/glyphSearch'
import { activateShownLayer } from '@/store/shownLayer'
import type { GlobalState, GlyphDraft } from '@/store/types'

type ImmerSet = (fn: (state: GlobalState) => void) => void

export const buildDraftActions = (set: ImmerSet) => ({
  saveGlyphDrafts: (drafts: GlyphDraft[]) => {
    const savedGlyphIds: string[] = []
    set((state) => {
      const { fontData, activeMasterId } = state
      if (!fontData) {
        return
      }
      const addedGlyphIds: string[] = []
      for (const { glyph: input, paths, width } of drafts) {
        let glyph = fontData.glyphs[input.id]
        if (!glyph) {
          fontData.glyphOrder ??= Object.keys(fontData.glyphs)
          fontData.glyphs[input.id] = createEmptyGlyph(
            input,
            newGlyphLayerId(state),
            width
          )
          glyph = fontData.glyphs[input.id]!
          if (!fontData.glyphOrder.includes(input.id)) {
            fontData.glyphOrder.push(input.id)
          }
          addedGlyphIds.push(input.id)
        } else if (!isGlyphGeometryLoaded(glyph)) {
          continue
        }
        let layer = getDraftLayer(fontData, glyph, activeMasterId)
        if (!layer && activeMasterId && glyph.layers) {
          glyph.layers[activeMasterId] = createEmptyMasterLayer(
            activeMasterId,
            fontData.sources?.[activeMasterId]?.name ?? activeMasterId,
            width
          )
          glyph.layerOrder = [...(glyph.layerOrder ?? []), activeMasterId]
          layer = glyph.layers[activeMasterId]!
        }
        if (
          !layer ||
          ((layer.paths.length > 0 || layer.componentRefs.length > 0) &&
            !isUnchangedSinceDraft(glyph, layer))
        ) {
          continue
        }
        // Copied outlines would bring the identifiers of their own glyph.
        layer.paths = withNewIds(paths).map((path) => ({
          ...path,
          identifier: undefined,
          nodes: path.nodes.map((node) => ({ ...node, identifier: undefined })),
        }))
        layer.metrics.width = width
        recomputeGlyphSidebearings(layer)
        glyph.customData = withReviewMark(glyph, layer)
        savedGlyphIds.push(input.id)
      }
      if (savedGlyphIds.length === 0) {
        return
      }
      markGlyphsDirty(state, savedGlyphIds)
      markGlyphsAdded(state, addedGlyphIds)
      const reviewFilter = getReviewFilter()
      if (
        !state.overviewCustomFilters.some(({ id }) => id === reviewFilter.id)
      ) {
        state.overviewCustomFilters = saveAppOverviewCustomFilters([
          ...state.overviewCustomFilters,
          reviewFilter,
        ])
      }
      activateShownLayer(state, state.fontData)
      syncFilteredGlyphList(state)
    })
    return savedGlyphIds
  },

  markGlyphsReviewed: (glyphIds: string[]) =>
    set((state) => {
      const reviewedIds = glyphIds.filter((id) => {
        const glyph = state.fontData?.glyphs[id]
        return glyph && needsReview(glyph)
      })
      for (const id of reviewedIds) {
        const glyph = state.fontData!.glyphs[id]!
        glyph.customData = withoutReviewMark(glyph)
      }
      markGlyphsDirty(state, reviewedIds)
      if (reviewedIds.length > 0) {
        syncFilteredGlyphList(state)
      }
    }),
})
