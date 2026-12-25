// Edits of the points of a centre line, which the same stroke in other masters
// repeats.
import type { StateCreator } from 'zustand'
import { recomputeGlyphSidebearings } from '@/domain/glyphGeometry'
import type { PathData } from '@/domain'
import { listOtherMasters } from '@/font/fittingLayers'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import { getKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { areAlike, drawAlike } from '@/lib/strokes/alikeStrokes'
import type { LineEdit } from '@/lib/strokes/lineEdits'
import { drawStroke, type OutlineKind } from '@/lib/strokes/reshapeStroke'
import { readStroke, withStroke, type Stroke } from '@/lib/strokes/stroke'
import {
  getOutlineKind,
  listTwins,
  readLayer,
  reselectPath,
} from '@/store/actions/strokeActions'
import { pickLayerLocks, useContourLocks } from '@/store/contourLocks'
import { markGlyphDirty } from '@/store/dirtyState'
import {
  carryMasterEdit,
  readOpenLayer,
  rememberMasterEdit,
  writePaths,
} from '@/store/masterEdits'
import type { GlobalState } from '@/store/types'

type ImmerSet = Parameters<
  StateCreator<GlobalState, [['zustand/immer', never]], []>
>[0]

const replacePath = (paths: PathData[], before: PathData, after: PathData) =>
  paths.map((path) => (path === before ? after : path))

const editLine = (
  path: PathData,
  { change, keepsShape }: LineEdit,
  kind: OutlineKind
): { path: PathData; stroke: Stroke } | null => {
  const before = readStroke(path)!
  const line = change(before.line)
  if (line === before.line) return { path, stroke: before }
  const stroke = line && { ...before, line }
  const after =
    stroke &&
    (keepsShape
      ? withStroke(path, path.nodes, stroke)
      : drawStroke(path, stroke, kind))
  return after && { path: after, stroke }
}

const editStrokeLine = (
  state: GlobalState,
  glyphId: string,
  pathId: string,
  edit: LineEdit
) => {
  const open = readOpenLayer(state, glyphId)
  const path = open?.layer.paths.find(({ id }) => id === pathId)
  const stroke = path && readStroke(path)
  const locks = pickLayerLocks(useContourLocks.getState(), state, glyphId)
  if (!open || !stroke || locks[open.layer.id]?.includes(pathId)) return
  const { fontData, glyph, layer } = open
  const kind = getOutlineKind(state, layer)
  const next = editLine(path, edit, kind)
  if (!next || next.path === path) return

  const follow = (twin: PathData) => {
    if (!areAlike(stroke, readStroke(twin)!)) return null
    const after = editLine(twin, edit, kind)
    return after && areAlike(next.stroke, after.stroke) ? after.path : null
  }
  const twins = listTwins(state, glyph, layer, readLayer(layer))
  const isFollowed = getKeepsMastersAlike()
  const found = (twins.get(pathId) ?? []).flatMap(({ layer: other, id }) => {
    if (locks[other.id]?.includes(id)) return []
    const before = other.paths.find((one) => one.id === id)!
    const after = (isFollowed && follow(before)) || before
    return [{ other, before, after, hasFollowed: after !== before }]
  })
  const changes = edit.keepsShape
    ? new Map<PathData, PathData>()
    : drawAlike(
        next.path,
        found.map(({ after }) => after),
        kind
      )
  const own = changes.get(next.path) ?? next.path
  const followed = found.flatMap(({ other, before, after, hasFollowed }) => {
    const twin = changes.get(after) ?? after
    if (twin === before) return []
    const paths = replacePath(other.paths, before, twin)
    recomputeGlyphSidebearings(writePaths(state, glyphId, other.id, paths))
    return hasFollowed
      ? [{ id: other.id, before: other.paths, after: paths }]
      : []
  })
  const paths = replacePath(layer.paths, path, own)
  recomputeGlyphSidebearings(writePaths(state, glyphId, layer.id, paths))
  reselectPath(state, own)
  if (edit.keepsShape) {
    // No outline changed, so there is nothing to tell.
    carryMasterEdit(state, glyphId, followed)
  } else if (isFollowed) {
    const others = listOtherMasters(fontData, glyph, layer)
    const layers = state.fontData!.glyphs[glyphId]!.layers!
    // Masters that were unlike before are not news.
    const missedIds = others.flatMap((other) =>
      followed.every(({ id }) => id !== other.id) &&
      haveCompatiblePaths(layer, other) &&
      !haveCompatiblePaths({ ...layer, paths }, layers[other.id]!)
        ? [other.id]
        : []
    )
    rememberMasterEdit(state, glyphId, others, followed, missedIds)
  }
  markGlyphDirty(state, glyphId)
}

export const buildStrokeLineActions = (set: ImmerSet) => ({
  editStrokeLine: (glyphId: string, pathId: string, edit: LineEdit) =>
    set((state) => editStrokeLine(state, glyphId, pathId, edit)),
})
