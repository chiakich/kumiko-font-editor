import { original } from 'immer'
import type { GlyphLayerData, PathData } from '@/domain'
import { recomputeGlyphSidebearings } from '@/domain/glyphGeometry'
import { getGlyphLayer } from '@/domain/glyphLayer'
import { listFittingLayers, listMastersTogether } from '@/font/fittingLayers'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import { followEdit } from '@/lib/masters/followEdit'
import { alignPathsTo, planMasterRepair } from '@/lib/masters/repairMasters'
import { getKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { markGlyphDirty } from '@/store/dirtyState'
import type { GlobalState } from '@/store/types'

interface EditPathsOptions {
  isOnlyHere?: boolean
  // For edits whose result depends on the shape, not only on the points.
  mustMatchShape?: boolean
}

const readOpenLayer = (state: GlobalState, glyphId: string) => {
  const { fontData } = original(state)!
  const glyph = fontData?.glyphs[glyphId]
  const layer = getGlyphLayer(glyph, null)
  return fontData && glyph && layer ? { fontData, glyph, layer } : null
}

const isSameList = (one: PathData[], other: PathData[]) =>
  one.length === other.length && one.every((path, at) => path === other[at])

const writePaths = (
  state: GlobalState,
  glyphId: string,
  layerId: string,
  paths: PathData[]
) => {
  const layer = state.fontData!.glyphs[glyphId]!.layers![layerId]!
  layer.paths = paths
  return layer
}

// The edit runs once for each master, so it must not change what it is given.
export const editPaths = (
  state: GlobalState,
  glyphId: string,
  edit: (paths: PathData[], isOpenLayer: boolean) => PathData[] | null,
  { isOnlyHere = false, mustMatchShape = false }: EditPathsOptions = {}
): GlyphLayerData | null => {
  const open = readOpenLayer(state, glyphId)
  const after = open && edit(open.layer.paths, true)
  if (!open || !after || isSameList(open.layer.paths, after)) return null
  const { fontData, glyph, layer } = open
  const others =
    isOnlyHere || !getKeepsMastersAlike()
      ? []
      : listFittingLayers(fontData, glyph, layer).filter(
          // Not where the points that match belong to different places.
          (other) => alignPathsTo(layer, other) === other.paths
        )
  const edited = { ...layer, paths: after }
  const followed = others.flatMap((other) => {
    const paths = followEdit(layer.paths, other.paths, (lent) =>
      edit(lent, false)
    )
    if (!paths) return []
    const result = { ...other, paths }
    const settled = mustMatchShape
      ? alignPathsTo(edited, result)
      : haveCompatiblePaths(edited, result) && paths
    return settled
      ? [{ id: other.id, before: other.paths, after: settled }]
      : []
  })
  for (const { id, after: paths } of followed) {
    recomputeGlyphSidebearings(writePaths(state, glyphId, id, paths))
  }
  state.masterEdit = followed.length > 0 ? { glyphId, layers: followed } : null
  markGlyphDirty(state, glyphId)
  return writePaths(state, glyphId, layer.id, after)
}

// Takes the last edit back where the open layer does not show it.
export const revertOtherMasters = (state: GlobalState) => {
  const edit = original(state)!.masterEdit
  const layers = original(state)!.fontData?.glyphs[edit?.glyphId ?? '']?.layers
  const unchanged = edit?.layers.filter(
    ({ id, after }) => layers?.[id]?.paths === after
  )
  state.masterEdit = null
  if (!edit || !unchanged?.length) return
  for (const { id, before } of unchanged) {
    recomputeGlyphSidebearings(writePaths(state, edit.glyphId, id, before))
  }
  markGlyphDirty(state, edit.glyphId)
}

export const repairMasters = (state: GlobalState, glyphId: string) => {
  const open = readOpenLayer(state, glyphId)
  const repair =
    open &&
    planMasterRepair(listMastersTogether(open.fontData, open.glyph, open.layer))
  if (!repair) return null
  for (const [layerId, paths] of Object.entries(repair.paths)) {
    recomputeGlyphSidebearings(writePaths(state, glyphId, layerId, paths))
  }
  state.selectedSegment = null
  state.masterEdit = null
  markGlyphDirty(state, glyphId)
  return repair
}
