import { current, original } from 'immer'
import type { StateCreator } from 'zustand'
import type { GlyphLayerData, PathData } from '@/domain'
import { generateId, recomputeGlyphSidebearings } from '@/domain/glyphGeometry'
import { ensureLoadedActiveLayer } from '@/domain/glyphLayer'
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

export const placeStrokes = (
  state: GlobalState,
  layer: GlyphLayerData,
  strokes: PathData[]
) => {
  for (const stroke of strokes) {
    const index = layer.paths.findIndex(({ id }) => id === stroke.id)
    layer.paths[index] = stroke
    reselectPath(state, stroke)
  }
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
      if (!layer) return
      const kind = getOutlineKind(state, layer)
      const strokes = updates.flatMap(({ pathId, stroke }) => {
        const path = layer.paths.find(({ id }) => id === pathId)
        return (path && drawStroke(current(path), stroke, kind)) ?? []
      })
      if (strokes.length === 0) return
      placeStrokes(state, layer, strokes)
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
      const strokes = current(source).paths.filter(
        (path) => pathIds.includes(path.id) && hasOwnOutline(path)
      )
      let didChange = false
      for (const [otherId, ratio] of Object.entries(ratios)) {
        const layer = glyph.layers?.[otherId]
        if (!layer || otherId === layerId) continue
        const kind = getOutlineKind(state, layer)
        for (const path of strokes) {
          const index = layer.paths.findIndex(({ id }) => id === path.id)
          const old =
            index < 0 ? null : readStroke(current(layer).paths[index]!)
          // An outline that was made from it by hand is not thrown away.
          if (index >= 0 && !old) continue
          const stroke = readStroke(path)!
          const weight = old?.weight ?? {
            x: Math.max(1, Math.round(stroke.weight.x * ratio.x)),
            y: Math.max(1, Math.round(stroke.weight.y * ratio.y)),
          }
          const drawn = drawStroke(path, { ...stroke, weight }, kind)
          if (!drawn) continue
          if (index < 0) layer.paths.push(drawn)
          else layer.paths[index] = drawn
          recomputeGlyphSidebearings(layer)
          didChange = true
        }
      }
      if (didChange) markGlyphDirty(state, glyphId)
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
