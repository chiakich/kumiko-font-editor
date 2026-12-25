import type { PathData } from '@/domain'
import { recomputeGlyphSidebearings } from '@/domain/glyphGeometry'
import { getActiveLayer } from '@/domain/glyphLayer'
import { withNewIds } from '@/store/actions/pathActions'
import { markGlyphDirty } from '@/store/dirtyState'
import { createEmptyMasterLayer } from '@/store/emptyGlyph'
import { readOpenLayer, rememberMasterEdit } from '@/store/masterEdits'
import type { GlobalState, MasterFill, WholeLayer } from '@/store/types'

type ImmerSet = (fn: (state: GlobalState) => void) => void

const fillMasters = (
  state: GlobalState,
  {
    fontData,
    glyph,
    layer: open,
  }: NonNullable<ReturnType<typeof readOpenLayer>>,
  fills: MasterFill[]
) =>
  fills.flatMap(({ masterId, width, paths, beside }) => {
    const target = state.fontData!.glyphs[glyph.id]!
    const before = getActiveLayer(glyph, masterId)
    const isAsPlanned = before
      ? before.componentRefs.length === 0 &&
        (before.paths === beside || before.paths.length + beside.length === 0)
      : beside.length === 0
    if (!isAsPlanned) return []
    let layer = getActiveLayer(target, masterId)
    if (!layer) {
      const name = fontData.sources?.[masterId]?.name ?? masterId
      target.layers![masterId] = createEmptyMasterLayer(masterId, name, width)
      target.layerOrder = [...(target.layerOrder ?? [open.id]), masterId]
      layer = target.layers![masterId]!
    }
    const after = [...beside, ...withNewIds(paths)]
    layer.paths = after
    layer.metrics.width ||= width
    recomputeGlyphSidebearings(layer)
    return [{ id: layer.id, before: beside, after }]
  })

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
      const followed = fillMasters(
        state,
        open,
        others.map((other) => ({ ...other, beside: [] }))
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
        followed,
        [],
        true
      )
      markGlyphDirty(state, glyphId)
    })
  },

  putPart: (
    glyphId: string,
    paths: PathData[],
    others: MasterFill[] = [],
    remember?: (pathIds: string[]) => void
  ) => {
    const added = withNewIds(paths)
    const pathIds = added.map(({ id }) => id)
    set((state) => {
      const open = readOpenLayer(state, glyphId)
      if (!open) return
      remember?.(pathIds)
      const { layer } = open
      const followed = fillMasters(state, open, others)
      const layers = state.fontData!.glyphs[glyphId]!.layers!
      layers[layer.id]!.paths = [...layer.paths, ...added]
      recomputeGlyphSidebearings(layers[layer.id]!)
      state.selectedNodeIds = []
      state.selectedSegment = null
      rememberMasterEdit(
        state,
        glyphId,
        followed.map(({ id }) => layers[id]!),
        followed,
        [],
        true
      )
      markGlyphDirty(state, glyphId)
    })
    return pathIds
  },
})
