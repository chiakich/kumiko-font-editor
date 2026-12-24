import type { PathData } from '@/domain'
import { recomputeGlyphSidebearings } from '@/domain/glyphGeometry'
import { getActiveLayer } from '@/domain/glyphLayer'
import { withNewIds } from '@/store/actions/pathActions'
import { markGlyphDirty } from '@/store/dirtyState'
import { createEmptyMasterLayer } from '@/store/emptyGlyph'
import { readOpenLayer, rememberMasterEdit } from '@/store/masterEdits'
import type { GlobalState, WholeLayer } from '@/store/types'

type ImmerSet = (fn: (state: GlobalState) => void) => void

export const buildWholeActions = (set: ImmerSet) => ({
  putWhole: (
    glyphId: string,
    layerId: string,
    // By part, in the layer that is open.
    parts: PathData[][],
    others: WholeLayer[] = []
  ): string[][] | null => {
    let added: string[][] | null = null
    set((state) => {
      const open = readOpenLayer(state, glyphId)
      if (
        open?.layer.id !== layerId ||
        open.layer.paths.length > 0 ||
        open.layer.componentRefs.length > 0
      ) {
        return
      }
      const glyph = state.fontData!.glyphs[glyphId]!
      const followed = others.flatMap(({ masterId, width, paths }) => {
        let layer = getActiveLayer(glyph, masterId)
        if (
          layer &&
          (layer.paths.length > 0 || layer.componentRefs.length > 0)
        ) {
          return []
        }
        if (!layer) {
          const name = open.fontData.sources?.[masterId]?.name ?? masterId
          glyph.layers![masterId] = createEmptyMasterLayer(
            masterId,
            name,
            width
          )
          glyph.layerOrder = [...(glyph.layerOrder ?? [layerId]), masterId]
          layer = glyph.layers![masterId]!
        }
        const after = withNewIds(paths)
        layer.paths = after
        recomputeGlyphSidebearings(layer)
        return [{ id: layer.id, before: [], after }]
      })
      const placed = parts.map(withNewIds)
      const layer = glyph.layers![layerId]!
      layer.paths = placed.flat()
      recomputeGlyphSidebearings(layer)
      state.selectedNodeIds = []
      state.selectedSegment = null
      rememberMasterEdit(
        state,
        glyphId,
        followed.map(({ id }) => glyph.layers![id]!),
        followed
      )
      markGlyphDirty(state, glyphId)
      added = placed.map((paths) => paths.map(({ id }) => id))
    })
    return added
  },
})
