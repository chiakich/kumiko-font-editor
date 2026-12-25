import { original } from 'immer'
import type { GlyphData, GlyphLayerData, PathData } from '@/domain'
import { recomputeGlyphSidebearings } from '@/domain/glyphGeometry'
import { getGlyphLayer } from '@/domain/glyphLayer'
import { pairContours, type ContourPairs } from '@/font/alikeMasters'
import { listOtherMasters, listMastersTogether } from '@/font/fittingLayers'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import { followEdit } from '@/lib/masters/followEdit'
import {
  alignPathsTo,
  doPathsMatch,
  planMasterRepair,
} from '@/lib/masters/repairMasters'
import type { StrokeWeight } from '@/lib/strokes/strokeDefaults'
import { getKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { markGlyphDirty } from '@/store/dirtyState'
import type { GlobalState, MasterEdit } from '@/store/types'

interface EditPathsOptions {
  isOnlyHere?: boolean
  // For edits whose result depends on the shape, not only on the points.
  mustMatchShape?: boolean
}

export const readOpenLayer = (state: GlobalState, glyphId: string) => {
  const { fontData } = original(state)!
  const glyph = fontData?.glyphs[glyphId]
  const layer = getGlyphLayer(glyph, null)
  return fontData && glyph && layer ? { fontData, glyph, layer } : null
}

const isSameList = (one: PathData[], other: PathData[]) =>
  one.length === other.length && one.every((path, at) => path === other[at])

export const writePaths = (
  state: GlobalState,
  glyphId: string,
  layerId: string,
  paths: PathData[]
) => {
  const layer = state.fontData!.glyphs[glyphId]!.layers![layerId]!
  layer.paths = paths
  return layer
}

// Null when a stroke was changed too, which other masters cannot repeat.
const listEditedContours = (
  before: PathData[],
  own: PathData[],
  after: PathData[]
) => {
  const strokes = before.filter((path) => !own.includes(path))
  return strokes.every((path) => after.includes(path))
    ? after.filter((path) => !strokes.includes(path))
    : null
}

const putStrokesBack = (
  before: PathData[],
  own: PathData[],
  after: PathData[],
  other: GlyphLayerData,
  contours: PathData[]
) => {
  let next = 0
  return after.map((path) => {
    const index = before.indexOf(path)
    return index >= 0 && !own.includes(path)
      ? other.paths[index]!
      : contours[next++]!
  })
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
  const follow = (other: GlyphLayerData, [own, theirs]: ContourPairs) => {
    const editedOwn = listEditedContours(layer.paths, own, after)
    if (!editedOwn || !doPathsMatch(own, theirs)) return null
    const paths = followEdit(own, theirs, (lent) => edit(lent, false))
    if (!paths) return null
    const edited = { ...layer, paths: editedOwn }
    const result = { ...other, paths }
    const aligned = mustMatchShape
      ? alignPathsTo(edited, result)
      : haveCompatiblePaths(edited, result)
        ? paths
        : null
    return aligned && putStrokesBack(layer.paths, own, after, other, aligned)
  }
  const followed: MasterEdit['layers'] = []
  const missedIds: string[] = []
  for (const other of others) {
    const pairs = pairContours(layer.paths, other.paths)
    const [own, theirs] = pairs ?? []
    const wereAlike =
      own &&
      theirs &&
      haveCompatiblePaths({ ...layer, paths: own }, { ...other, paths: theirs })
    const paths = wereAlike && follow(other, pairs!)
    if (paths) {
      followed.push({ id: other.id, before: other.paths, after: paths })
      recomputeGlyphSidebearings(writePaths(state, glyphId, other.id, paths))
    } else if (wereAlike) {
      // Masters that were unlike before are not news.
      missedIds.push(other.id)
    }
  }
  rememberMasterEdit(state, glyphId, others, followed, missedIds)
  markGlyphDirty(state, glyphId)
  return writePaths(state, glyphId, layer.id, after)
}

// For edits that were worked out for all masters at once, the open one first.
export const writeMasters = (
  state: GlobalState,
  glyphId: string,
  plans: Array<{ layer: GlyphLayerData; paths: PathData[] }>
) => {
  const changed = plans.filter(
    ({ layer, paths }) => !isSameList(layer.paths, paths)
  )
  for (const { layer, paths } of changed) {
    recomputeGlyphSidebearings(writePaths(state, glyphId, layer.id, paths))
  }
  const [open, ...others] = plans.map(({ layer }) => layer)
  const followed = changed.flatMap(({ layer, paths }) =>
    layer === open ? [] : { id: layer.id, before: layer.paths, after: paths }
  )
  rememberMasterEdit(state, glyphId, others, followed)
  markGlyphDirty(state, glyphId)
}

// For what is said about it, and to take it back.
export const rememberMasterEdit = (
  state: GlobalState,
  glyphId: string,
  others: GlyphLayerData[],
  followed: MasterEdit['layers'],
  missedIds: string[] = [],
  hasOwnParts = false
) => {
  const open = readOpenLayer(state, glyphId)
  if (open && others.length > 0) {
    const { glyph, layer } = open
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
      ...(hasOwnParts && { hasOwnParts }),
    }
  }
}

// Keeps a note that is up right after a change that needs none of its own.
export const carryMasterEdit = (
  state: GlobalState,
  glyphId: string,
  followed: MasterEdit['layers']
) => {
  const last = original(state)!.masterEdit
  if (last?.glyphId !== glyphId || last.layers.length === 0) return
  const layers = last.layers.map((entry) => {
    const next = followed.find(
      ({ id, before }) => id === entry.id && before === entry.after
    )
    return next ? { ...entry, after: next.after } : entry
  })
  state.masterEdit = { ...last, layers, isCarried: true }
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

export const repairMasters = (
  state: GlobalState,
  glyphId: string,
  weights?: Record<string, StrokeWeight>
) => {
  const open = readOpenLayer(state, glyphId)
  const repair =
    open &&
    planMasterRepair(
      listMastersTogether(open.fontData, open.glyph, open.layer),
      weights
    )
  if (!repair) return null
  for (const [layerId, paths] of Object.entries(repair.paths)) {
    recomputeGlyphSidebearings(writePaths(state, glyphId, layerId, paths))
  }
  state.selectedSegment = null
  state.masterEdit = null
  markGlyphDirty(state, glyphId)
  return repair
}
