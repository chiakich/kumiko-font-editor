import { current } from 'immer'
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
import { withoutStroke, type Stroke } from '@/lib/strokes/stroke'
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
  pickOutlineKind(layer.paths, state.fontData?.settings?.outlineType)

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

  updateStroke: (glyphId: string, pathId: string, stroke: Stroke) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      const index = layer?.paths.findIndex(({ id }) => id === pathId) ?? -1
      const path =
        layer &&
        index >= 0 &&
        drawStroke(
          current(layer.paths[index]!),
          stroke,
          getOutlineKind(state, layer)
        )
      if (!path) return
      layer.paths[index] = path
      recomputeGlyphSidebearings(layer)
      reselectPath(state, path)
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
