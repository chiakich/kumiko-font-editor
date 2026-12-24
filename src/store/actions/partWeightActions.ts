import type { StateCreator } from 'zustand'
import type { PathData } from '@/domain'
import { recomputeGlyphSidebearings } from '@/domain/glyphGeometry'
import { ensureLoadedActiveLayer } from '@/domain/glyphLayer'
import { getStroke } from '@/lib/strokes/stroke'
import { placeStrokes } from '@/store/actions/strokeActions'
import { markGlyphDirty } from '@/store/dirtyState'
import type { GlobalState } from '@/store/types'

type ImmerSet = Parameters<
  StateCreator<GlobalState, [['zustand/immer', never]], []>
>[0]

export const buildPartWeightActions = (set: ImmerSet) => ({
  // Takes the changed paths of the open layer, which keep their ids. Nodes of
  // plain contours stay, so other masters still fit.
  setPartWeight: (glyphId: string, layerId: string, changed: PathData[]) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      if (!glyph || layer?.id !== layerId || changed.length === 0) return
      const strokes = changed.filter((path) => getStroke(path) !== null)
      const contours = new Map(
        changed.flatMap((path) =>
          strokes.includes(path) ? [] : [[path.id, path]]
        )
      )
      layer.paths.forEach((path, index) => {
        const next = contours.get(path.id)
        if (next) layer.paths[index] = next
      })
      placeStrokes(state, glyph, layer, strokes)
      recomputeGlyphSidebearings(layer)
      markGlyphDirty(state, glyphId)
    }),
})
