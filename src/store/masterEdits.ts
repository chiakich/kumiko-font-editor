import { original } from 'immer'
import type { GlyphData, GlyphLayerData, PathData } from '@/domain'
import { recomputeGlyphSidebearings } from '@/domain/glyphGeometry'
import { getGlyphLayer } from '@/domain/glyphLayer'
import { listOtherMasters, listMastersTogether } from '@/font/fittingLayers'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import { followEdit } from '@/lib/masters/followEdit'
import {
  alignPathsTo,
  doPathsMatch,
  planMasterRepair,
} from '@/lib/masters/repairMasters'
import { getKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { markGlyphDirty } from '@/store/dirtyState'
import type { GlobalState, MasterEdit } from '@/store/types'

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
      : listOtherMasters(fontData, glyph, layer)
  const edited = { ...layer, paths: after }
  const follow = (other: GlyphLayerData) => {
    if (
      !haveCompatiblePaths(layer, other) ||
      !doPathsMatch(layer.paths, other.paths)
    ) {
      return null
    }
    const paths = followEdit(layer.paths, other.paths, (lent) =>
      edit(lent, false)
    )
    const result = paths && { ...other, paths }
    if (!result || !mustMatchShape) {
      return result && haveCompatiblePaths(edited, result) ? paths : null
    }
    return alignPathsTo(edited, result)
  }
  const followed: MasterEdit['layers'] = []
  const missedIds: string[] = []
  for (const other of others) {
    const paths = follow(other)
    if (paths) {
      followed.push({ id: other.id, before: other.paths, after: paths })
      recomputeGlyphSidebearings(writePaths(state, glyphId, other.id, paths))
    } else if (haveCompatiblePaths(layer, other)) {
      // Masters that were unlike before are not news.
      missedIds.push(other.id)
    }
  }
  if (others.length > 0) {
    const last = original(state)!.masterEdit
    const earlier =
      last && isStillOpen(last, glyph) ? listUnchanged(last, glyph) : []
    const beforeAll = new Map(earlier.map((entry) => [entry.id, entry]))
    for (const entry of followed) {
      const { before } = beforeAll.get(entry.id) ?? entry
      beforeAll.set(entry.id, { ...entry, before })
    }
    state.masterEdit = {
      glyphId,
      openLayerId: layer.id,
      layers: [...beforeAll.values()],
      missedIds,
    }
  }
  markGlyphDirty(state, glyphId)
  return writePaths(state, glyphId, layer.id, after)
}

const isStillOpen = (edit: MasterEdit, glyph: GlyphData) =>
  edit.glyphId === glyph.id &&
  edit.openLayerId === getGlyphLayer(glyph, null)?.id

const listUnchanged = ({ layers }: MasterEdit, glyph: GlyphData) =>
  layers.filter(({ id, after }) => glyph.layers?.[id]?.paths === after)

// The masters that a revert would change.
export const listRevertible = ({
  fontData,
  masterEdit,
}: Pick<GlobalState, 'fontData' | 'masterEdit'>) => {
  const glyph = fontData?.glyphs[masterEdit?.glyphId ?? '']
  return masterEdit && glyph && isStillOpen(masterEdit, glyph)
    ? listUnchanged(masterEdit, glyph)
    : []
}

export const revertOtherMasters = (state: GlobalState) => {
  const before = original(state)!
  const layers = listRevertible(before)
  const { glyphId, openLayerId } = before.masterEdit ?? {}
  state.masterEdit = null
  if (!glyphId || !openLayerId || layers.length === 0) return
  for (const entry of layers) {
    recomputeGlyphSidebearings(
      writePaths(state, glyphId, entry.id, entry.before)
    )
  }
  // An undo shows a layer that changed, which should be the one now open.
  const glyph = state.fontData!.glyphs[glyphId]!
  glyph.layers![openLayerId] = {
    ...before.fontData!.glyphs[glyphId]!.layers![openLayerId]!,
  }
  markGlyphDirty(state, glyphId)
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
