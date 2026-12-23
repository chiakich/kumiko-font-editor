import { current, original } from 'immer'
import type { StateCreator } from 'zustand'
import type { GlyphData, GlyphLayerData, PathData } from '@/domain'
import { generateId, recomputeGlyphSidebearings } from '@/domain/glyphGeometry'
import { ensureLoadedActiveLayer } from '@/domain/glyphLayer'
import { isMasterLayer } from '@/lib/glyph/masterLayers'
import type { OutlineOffsetOptions } from '@/lib/outlineOffset'
import { emboldenPaths } from '@/lib/strokes/emboldenPaths'
import { drawAlike, findTwin } from '@/lib/strokes/alikeStrokes'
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

// A bold master can need points that a light one does not, so both get them.
const matchMasters = (
  state: GlobalState,
  glyph: GlyphData,
  layer: GlyphLayerData,
  pathIds: string[]
) => {
  if (pathIds.length === 0 || !isMasterLayer(layer)) return
  const kind = getOutlineKind(state, layer)
  const others = Object.values(glyph.layers ?? {}).filter(
    (other) =>
      other.id !== layer.id &&
      isMasterLayer(other) &&
      other.paths.some(({ stroke }) => stroke) &&
      getOutlineKind(state, other) === kind
  )
  if (others.length === 0) return
  const { paths } = current(layer)
  for (const path of paths.filter(({ id }) => pathIds.includes(id))) {
    const twins = others.flatMap((other) => {
      const twin = findTwin(paths, path, current(other).paths)
      return twin ? [{ layer: other, path: twin }] : []
    })
    const changes = drawAlike(
      path,
      twins.map((twin) => twin.path),
      kind
    )
    const own = changes.get(path)
    if (own) {
      replacePath(layer, own)
      reselectPath(state, own)
    }
    for (const twin of twins) {
      const next = changes.get(twin.path)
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
  for (const stroke of strokes) {
    replacePath(layer, stroke)
    reselectPath(state, stroke)
  }
  matchMasters(
    state,
    glyph,
    layer,
    strokes.map(({ id }) => id)
  )
}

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

  // Puts strokes into other layers, by how much thicker they are there.
  copyStrokes: (
    glyphId: string,
    layerId: string,
    pathIds: string[],
    ratios: Record<string, { x: number; y: number }>
  ) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const source = glyph?.layers?.[layerId]
      if (!glyph || !source) return
      const { paths } = current(source)
      const strokes = paths.filter(
        (path) => pathIds.includes(path.id) && hasOwnOutline(path)
      )
      let didChange = false
      for (const [otherId, ratio] of Object.entries(ratios)) {
        const layer = glyph.layers?.[otherId]
        if (!layer || otherId === layerId) continue
        const kind = getOutlineKind(state, layer)
        for (const path of strokes) {
          const old = findTwin(paths, path, current(layer).paths)
          const own = old && readStroke(old)
          // An outline that was made from it by hand is not thrown away.
          if (old && !own) continue
          const stroke = readStroke(path)!
          const weight = own?.weight ?? {
            x: Math.max(1, Math.round(stroke.weight.x * ratio.x)),
            y: Math.max(1, Math.round(stroke.weight.y * ratio.y)),
          }
          const drawn = drawStroke(old ?? path, { ...stroke, weight }, kind)
          if (!drawn) continue
          if (old) replacePath(layer, drawn)
          else layer.paths.push(drawn)
          recomputeGlyphSidebearings(layer)
          didChange = true
        }
      }
      if (!didChange) return
      matchMasters(state, glyph, source, pathIds)
      markGlyphDirty(state, glyphId)
    }),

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
