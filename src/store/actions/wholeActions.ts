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
    { width, parts }: { width: number; parts: PathData[][] },
    others: WholeLayer[] = [],
    remember?: (pathIds: string[][]) => void
  ) => {
    const placed = parts.map(withNewIds)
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
      // Those who hear of the change look up which parts these are.
      remember?.(placed.map((paths) => paths.map(({ id }) => id)))
      const followed = others.flatMap(
        ({ masterId, width: otherWidth, paths }) => {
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
              otherWidth
            )
            glyph.layerOrder = [...(glyph.layerOrder ?? [layerId]), masterId]
            layer = glyph.layers![masterId]!
          }
          const after = withNewIds(paths)
          layer.paths = after
          layer.metrics.width ||= otherWidth
          recomputeGlyphSidebearings(layer)
          return [{ id: layer.id, before: [], after }]
        }
      )
      const layer = glyph.layers![layerId]!
      layer.paths = placed.flat()
      layer.metrics.width ||= width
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
    })
  },
})
