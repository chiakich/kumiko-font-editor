import { current, isDraft, original } from 'immer'
import type { StateCreator } from 'zustand'
import type { GlyphData, GlyphLayerData, PathData } from '@/domain'
import { generateId, recomputeGlyphSidebearings } from '@/domain/glyphGeometry'
import { ensureLoadedActiveLayer } from '@/domain/glyphLayer'
import { locationsMatch } from '@/font/designspaceLocation'
import type { OutlineOffsetOptions } from '@/lib/outlineOffset'
import { emboldenPaths } from '@/lib/strokes/emboldenPaths'
import { isDesignLayer } from '@/lib/glyph/masterLayers'
import { drawAlike } from '@/lib/strokes/alikeStrokes'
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
} from '@/lib/strokes/reshapeStroke'
import {
  hasOwnOutline,
  readStroke,
  withoutStroke,
  type Stroke,
} from '@/lib/strokes/stroke'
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

const getOutlineKind = (state: GlobalState, layer: GlyphLayerData) =>
  // Reading a whole font through a draft is slow.
  pickOutlineKind(layer.paths, original(state)?.fontData)

const selectPath = (state: GlobalState, path: PathData) => {
  state.selectedNodeIds = path.nodes.map((node) => `${path.id}:${node.id}`)
  state.selectedSegment = null
}

// The new outline can have more or fewer points than the one selected.
const reselectPath = (state: GlobalState, { id, nodes }: PathData) => {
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

// Roman and italic need not match.
const isOnSameDiscretePlace = (
  { fontData }: GlobalState,
  one: GlyphLayerData,
  other: GlyphLayerData
) => {
  const axes = (fontData?.axes?.axes ?? []).filter(
    ({ values }) => values?.length
  )
  if (axes.length === 0) return true
  const locationOf = (layer: GlyphLayerData) =>
    (layer.type === 'brace' ? layer.braceLocation : null) ??
    fontData?.sources?.[layer.associatedMasterId ?? layer.id]?.location
  const [here, there] = [locationOf(one), locationOf(other)]
  return Boolean(here && there && locationsMatch(here, there, axes))
}

interface Twin {
  layer: GlyphLayerData
  id: string
}

const readLayer = ({ paths, metrics }: GlyphLayerData): StrokeLayer => ({
  paths: isDraft(paths) ? current(paths) : paths,
  width: metrics.width,
})

// The same strokes in the other layers that masters are interpolated from.
const listTwins = (
  state: GlobalState,
  glyph: GlyphData,
  layer: GlyphLayerData,
  own: StrokeLayer
) => {
  const twins = new Map<string, Twin[]>()
  if (!isDesignLayer(layer)) return twins
  const kind = getOutlineKind(state, layer)
  for (const other of Object.values(glyph.layers ?? {})) {
    if (
      other.id === layer.id ||
      !isDesignLayer(other) ||
      !other.paths.some(({ stroke }) => stroke) ||
      getOutlineKind(state, other) !== kind ||
      !isOnSameDiscretePlace(state, layer, other)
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

const readTwin = ({ layer, id }: Twin) =>
  current(layer).paths.find((path) => path.id === id)!

// A bold master can need points that a light one does not, so both get them.
const matchTwins = (
  state: GlobalState,
  layer: GlyphLayerData,
  twinsOf: Map<string, Twin[]>,
  pathIds: string[]
) => {
  const kind = getOutlineKind(state, layer)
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
      replacePath(twin.layer, next)
      recomputeGlyphSidebearings(twin.layer)
    })
  }
}

// Ends of another shape have other points, so masters share them.
const matchCuts = (
  state: GlobalState,
  before: PathData[],
  strokes: PathData[],
  twinsOf: Map<string, Twin[]>
) => {
  const cuts = new Map(before.map(({ id, stroke }) => [id, stroke?.cut]))
  for (const { id, stroke } of strokes) {
    if (!stroke || stroke.cut === cuts.get(id)) continue
    for (const twin of twinsOf.get(id) ?? []) {
      const path = readTwin(twin)
      const own = readStroke(path)
      const kind = getOutlineKind(state, twin.layer)
      const next = own && drawStroke(path, { ...own, cut: stroke.cut }, kind)
      if (!next) continue
      replacePath(twin.layer, next)
      recomputeGlyphSidebearings(twin.layer)
    }
  }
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
  matchCuts(state, before.paths, strokes, twinsOf)
  matchTwins(
    state,
    layer,
    twinsOf,
    strokes.map(({ id }) => id)
  )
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
          const weight = (twin && readStroke(twin)?.weight) ?? {
            x: Math.max(1, Math.round(stroke.weight.x * ratio.x)),
            y: Math.max(1, Math.round(stroke.weight.y * ratio.y)),
          }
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
      matchTwins(state, source, listTwins(state, glyph, source, own), pathIds)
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
