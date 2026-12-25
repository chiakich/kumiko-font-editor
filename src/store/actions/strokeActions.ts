import { current, isDraft, original } from 'immer'
import type { StateCreator } from 'zustand'
import type { GlyphData, GlyphLayerData, PathData, PathNode } from '@/domain'
import { generateId, recomputeGlyphSidebearings } from '@/domain/glyphGeometry'
import { ensureLoadedActiveLayer } from '@/domain/glyphLayer'
import { listOtherMasters } from '@/font/fittingLayers'
import type { OutlineOffsetOptions } from '@/lib/outlineOffset'
import { emboldenPaths } from '@/lib/strokes/emboldenPaths'
import { getKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { rememberMasterEdit } from '@/store/masterEdits'
import { drawAlike, looksOther } from '@/lib/strokes/alikeStrokes'
import {
  findCovered,
  findTwins,
  type StrokeLayer,
} from '@/lib/strokes/strokeTwins'
import {
  drawStroke,
  followMove,
  pickOutlineKind,
  runsClockwise,
  type OutlineKind,
} from '@/lib/strokes/reshapeStroke'
import {
  hasOwnOutline,
  readStroke,
  withoutStroke,
  type Stroke,
} from '@/lib/strokes/stroke'
import { scaleWeight } from '@/lib/strokes/strokeDefaults'
import { pickLayerLocks, useContourLocks } from '@/store/contourLocks'
import { markGlyphDirty } from '@/store/dirtyState'
import type { GlobalState } from '@/store/types'

type ImmerSet = Parameters<
  StateCreator<GlobalState, [['zustand/immer', never]], []>
>[0]

export interface NodeMove {
  pathId: string
  nodeId: string
  newPos: { x: number; y: number }
}

export interface StrokeCopies {
  changed: string[]
  blocked: string[]
}

export const getOutlineKind = (state: GlobalState, layer: GlyphLayerData) =>
  // Reading a whole font through a draft is slow.
  pickOutlineKind(layer.paths, original(state)?.fontData)

const selectPath = (state: GlobalState, path: PathData) => {
  state.selectedNodeIds = path.nodes.map((node) => `${path.id}:${node.id}`)
  state.selectedSegment = null
}

// The new outline can have more or fewer points than the one selected.
export const reselectPath = (state: GlobalState, { id, nodes }: PathData) => {
  const isOther = (key: string) => !key.startsWith(`${id}:`)
  if (!state.selectedNodeIds.every(isOther)) {
    state.selectedNodeIds = [
      ...state.selectedNodeIds.filter(isOther),
      ...nodes.map((node) => `${id}:${node.id}`),
    ]
  }
}

// Strokes that these moves scale, turn or mirror as a whole, drawn anew.
export const listMovedStrokes = (
  state: GlobalState,
  layer: GlyphLayerData,
  moves: NodeMove[]
): PathData[] => {
  if (!layer.paths.some(({ stroke }) => stroke)) {
    return []
  }
  const places = new Map(
    moves.map(({ pathId, nodeId, newPos }) => [`${pathId}:${nodeId}`, newPos])
  )
  return layer.paths.flatMap((path) => {
    if (
      !path.stroke ||
      !path.nodes.every(({ id }) => places.has(`${path.id}:${id}`))
    ) {
      return []
    }
    const before = current(path)
    const after = before.nodes.map((node) => ({
      ...node,
      ...places.get(`${path.id}:${node.id}`)!,
    }))
    return followMove(before, after, getOutlineKind(state, layer)) ?? []
  })
}

const replacePath = (layer: GlyphLayerData, path: PathData) => {
  layer.paths[layer.paths.findIndex(({ id }) => id === path.id)] = path
}

interface Twin {
  layer: GlyphLayerData
  id: string
}

export const readLayer = ({ paths, metrics }: GlyphLayerData): StrokeLayer => ({
  paths: isDraft(paths) ? current(paths) : paths,
  width: metrics.width,
})

// The same strokes in the other layers that masters are interpolated from.
export const listTwins = (
  state: GlobalState,
  glyph: GlyphData,
  layer: GlyphLayerData,
  own: StrokeLayer
) => {
  const twins = new Map<string, Twin[]>()
  const { fontData } = original(state)!
  const kind = getOutlineKind(state, layer)
  for (const { id: otherId } of listOtherMasters(fontData!, glyph, layer)) {
    const other = glyph.layers![otherId]!
    if (
      !other.paths.some(({ stroke }) => stroke) ||
      getOutlineKind(state, other) !== kind
    ) {
      continue
    }
    for (const [id, twin] of findTwins(own, readLayer(other))) {
      const known = twins.get(id) ?? []
      twins.set(id, [...known, { layer: other, id: twin.id }])
    }
  }
  return twins
}

const findLocked = (state: GlobalState, glyphId: string) => {
  const locks = pickLayerLocks(useContourLocks.getState(), state, glyphId)
  return ({ layer, id }: Twin) => Boolean(locks[layer.id]?.includes(id))
}

const readTwin = ({ layer, id }: Twin) =>
  current(layer).paths.find((path) => path.id === id)!

// A bold master can need points that a light one does not, so both get them.
// Tells in which of the other layers that can be seen, and where a lock is in
// the way.
export const matchTwins = (
  state: GlobalState,
  glyphId: string,
  layer: GlyphLayerData,
  twinsOf: Map<string, Twin[]>,
  pathIds: string[]
) => {
  const kind = getOutlineKind(state, layer)
  const isLocked = findLocked(state, glyphId)
  const movedIds = new Set<string>()
  const lockedIds = new Set<string>()
  for (const id of pathIds) {
    const path = current(layer).paths.find((one) => one.id === id)
    const twins = twinsOf.get(id)
    if (!path || !twins) continue
    const paths = twins.map(readTwin)
    const changes = drawAlike(path, paths, kind)
    const own = changes.get(path)
    if (own) {
      replacePath(layer, own)
      reselectPath(state, own)
    }
    twins.forEach((twin, index) => {
      const next = changes.get(paths[index]!)
      if (!next) return
      if (looksOther(paths[index]!, next)) {
        const isKept = isLocked(twin)
        ;(isKept ? lockedIds : movedIds).add(twin.layer.id)
        if (isKept) return
      }
      replacePath(twin.layer, next)
      recomputeGlyphSidebearings(twin.layer)
    })
  }
  return { movedIds, lockedIds }
}

// Ends of another shape have other points, so masters share them.
const matchCuts = (
  state: GlobalState,
  glyphId: string,
  before: PathData[],
  strokes: PathData[],
  twinsOf: Map<string, Twin[]>
) => {
  const cuts = new Map(before.map(({ id, stroke }) => [id, stroke?.cut]))
  const changed = strokes.filter(
    ({ id, stroke }) => stroke && stroke.cut !== cuts.get(id)
  )
  if (changed.length === 0 || !getKeepsMastersAlike()) return null
  const isLocked = findLocked(state, glyphId)
  const layerIds = new Set<string>()
  for (const { id, stroke } of changed) {
    for (const twin of twinsOf.get(id) ?? []) {
      if (isLocked(twin)) continue
      const path = readTwin(twin)
      const own = readStroke(path)
      const kind = getOutlineKind(state, twin.layer)
      const next = own && drawStroke(path, { ...own, cut: stroke!.cut }, kind)
      if (!next) continue
      replacePath(twin.layer, next)
      recomputeGlyphSidebearings(twin.layer)
      layerIds.add(twin.layer.id)
    }
  }
  return layerIds
}

const tellFollowed = (
  state: GlobalState,
  glyph: GlyphData,
  layer: GlyphLayerData,
  layerIds: Set<string>,
  hasMissed: (layer: GlyphLayerData) => boolean
) => {
  const old = original(state)!.fontData!
  const others = listOtherMasters(
    old,
    old.glyphs[glyph.id]!,
    old.glyphs[glyph.id]!.layers![layer.id]!
  )
  const followed = others.flatMap(({ id, paths }) => {
    if (!layerIds.has(id)) return []
    const other = glyph.layers![id]!
    // The very list that is in the layer afterwards.
    const after = current(other).paths
    other.paths = after
    return [{ id, before: paths, after }]
  })
  const missedIds = others.flatMap((other) =>
    !layerIds.has(other.id) && hasMissed(other) ? [other.id] : []
  )
  rememberMasterEdit(state, glyph.id, others, followed, missedIds)
}

export const placeStrokes = (
  state: GlobalState,
  glyph: GlyphData,
  layer: GlyphLayerData,
  strokes: PathData[]
) => {
  if (strokes.length === 0) return
  // Where they were before this change, which can take them far.
  const before = readLayer(isDraft(layer) ? original(layer)! : layer)
  const twinsOf = listTwins(state, glyph, layer, before)
  for (const stroke of strokes) {
    replacePath(layer, stroke)
    reselectPath(state, stroke)
  }
  const cutIds = matchCuts(state, glyph.id, before.paths, strokes, twinsOf)
  const { movedIds, lockedIds } = matchTwins(
    state,
    glyph.id,
    layer,
    twinsOf,
    strokes.map(({ id }) => id)
  )
  if (cutIds || movedIds.size > 0 || lockedIds.size > 0) {
    const layerIds = new Set([...(cutIds ?? []), ...movedIds])
    tellFollowed(
      state,
      glyph,
      layer,
      layerIds,
      ({ id, paths }) =>
        lockedIds.has(id) ||
        (cutIds !== null && paths.length === layer.paths.length)
    )
  }
}

// Another path can have its id already.
const asNewPath = (path: PathData, paths: PathData[]): PathData =>
  paths.some(({ id }) => id === path.id)
    ? {
        ...path,
        id: generateId('path'),
        nodes: path.nodes.map((node) => ({ ...node, id: generateId('node') })),
      }
    : path

// Tells whether anything changed, and whether points have other ids now.
export const emboldenLayer = (
  state: GlobalState,
  glyph: GlyphData,
  layer: GlyphLayerData,
  distance: number,
  options: OutlineOffsetOptions
) => {
  const before = current(layer.paths)
  const kind = before.some(({ stroke }) => stroke)
    ? getOutlineKind(state, layer)
    : 'cubic'
  const { paths, rebuilt, strokes } = emboldenPaths(
    before,
    distance,
    options,
    kind
  )
  if (paths === before && strokes.length === 0) return null
  if (paths !== before) layer.paths = paths
  placeStrokes(state, glyph, layer, strokes)
  recomputeGlyphSidebearings(layer)
  return { rebuilt }
}

export const buildStrokeActions = (set: ImmerSet) => ({
  addStroke: (glyphId: string, stroke: Stroke): string | null => {
    let addedId: string | null = null
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      if (!layer) return
      const kind = getOutlineKind(state, layer)
      const path = drawStroke(
        { id: generateId('path'), closed: true, nodes: [] },
        { ...stroke, isClockwise: runsClockwise(layer.paths, kind) },
        kind
      )
      if (!path) return
      layer.paths.push(path)
      addedId = path.id
      recomputeGlyphSidebearings(layer)
      selectPath(state, path)
      markGlyphDirty(state, glyphId)
    })
    return addedId
  },

  // A stroke of the brush, with a contour for each hole in its loops.
  addInk: (
    glyphId: string,
    outline: (options: {
      kind: OutlineKind
      isClockwise: boolean
      unitsPerEm?: number
    }) => PathNode[][]
  ) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      if (!layer) return
      const kind = getOutlineKind(state, layer)
      const paths = outline({
        kind,
        isClockwise: runsClockwise(layer.paths, kind),
        unitsPerEm: state.fontData?.unitsPerEm,
      }).map((nodes) => ({ id: generateId('path'), closed: true, nodes }))
      if (paths.length === 0) return
      layer.paths.push(...paths)
      recomputeGlyphSidebearings(layer)
      state.selectedNodeIds = paths.flatMap(({ id, nodes }) =>
        nodes.map((node) => `${id}:${node.id}`)
      )
      state.selectedSegment = null
      markGlyphDirty(state, glyphId)
    }),

  updateStrokes: (
    glyphId: string,
    updates: Array<{ pathId: string; stroke: Stroke }>
  ) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      if (!glyph || !layer) return
      const kind = getOutlineKind(state, layer)
      const strokes = updates.flatMap(({ pathId, stroke }) => {
        const path = layer.paths.find(({ id }) => id === pathId)
        return (path && drawStroke(current(path), stroke, kind)) ?? []
      })
      if (strokes.length === 0) return
      placeStrokes(state, glyph, layer, strokes)
      recomputeGlyphSidebearings(layer)
      markGlyphDirty(state, glyphId)
    }),

  // Puts strokes into other layers, by how much thicker they are there. Tells
  // which layers got them and where one was left out.
  copyStrokes: (
    glyphId: string,
    layerId: string,
    pathIds: string[],
    ratios: Record<string, { x: number; y: number }>
  ): StrokeCopies => {
    const copies: StrokeCopies = { changed: [], blocked: [] }
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const source = glyph?.layers?.[layerId]
      if (!glyph || !source) return
      const own = readLayer(source)
      const strokes = own.paths.filter(
        (path) => pathIds.includes(path.id) && hasOwnOutline(path)
      )
      for (const [otherId, ratio] of Object.entries(ratios)) {
        const layer = glyph.layers?.[otherId]
        if (!layer || otherId === layerId || strokes.length === 0) continue
        const kind = getOutlineKind(state, layer)
        const there = readLayer(layer)
        const twins = findTwins(own, there)
        const drawn = strokes.flatMap((path) => {
          const twin = twins.get(path.id)
          const stroke = readStroke(path)!
          const weight =
            (twin && readStroke(twin)?.weight) ??
            scaleWeight(stroke.weight, ratio)
          const next = drawStroke(twin ?? path, { ...stroke, weight }, kind)
          return next ? [{ next, twin }] : []
        })
        let count = 0
        for (const { next, twin } of drawn) {
          // An outline that was made from it by hand is not thrown away.
          if (!twin && findCovered(next, there.paths)) continue
          if (twin) replacePath(layer, next)
          else layer.paths.push(asNewPath(next, there.paths))
          count += 1
        }
        if (count < strokes.length) copies.blocked.push(otherId)
        if (count > 0) {
          recomputeGlyphSidebearings(layer)
          copies.changed.push(otherId)
        }
      }
      if (copies.changed.length === 0) return
      matchTwins(
        state,
        glyphId,
        source,
        listTwins(state, glyph, source, own),
        pathIds
      )
      markGlyphDirty(state, glyphId)
    })
    return copies
  },

  // The outline stays as it is.
  releaseStrokes: (glyphId: string, pathIds: string[]) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      if (!layer?.paths.some((p) => p.stroke && pathIds.includes(p.id))) return
      layer.paths = layer.paths.map((path) =>
        path.stroke && pathIds.includes(path.id) ? withoutStroke(path) : path
      )
      markGlyphDirty(state, glyphId)
    }),
})
