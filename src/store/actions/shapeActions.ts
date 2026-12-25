// Edits of whole contours that other masters repeat.
import { current } from 'immer'
import type { StateCreator } from 'zustand'
import type { GlyphLayerData, PathData } from '@/domain'
import { generateId, recomputeGlyphSidebearings } from '@/domain/glyphGeometry'
import { listOtherMasters } from '@/font/fittingLayers'
import type { Point } from '@/lib/curves/bezier'
import { startTurn, toAngle } from '@/lib/glyph/turnPaths'
import { findSameContours } from '@/lib/masters/sameContours'
import { getKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import {
  getOutlineKind,
  listTwins,
  matchTwins,
  readLayer,
  reselectPath,
} from '@/store/actions/strokeActions'
import { markGlyphDirty } from '@/store/dirtyState'
import {
  readOpenLayer,
  rememberMasterEdit,
  writePaths,
} from '@/store/masterEdits'
import type { GlobalState, MasterEdit } from '@/store/types'

type ImmerSet = Parameters<
  StateCreator<GlobalState, [['zustand/immer', never]], []>
>[0]

// Whole units, so that a stroke still fits its centre line.
const copyPath = (path: PathData, id: string, by: Point): PathData => ({
  ...path,
  id,
  identifier: undefined,
  nodes: path.nodes.map((node) => ({
    ...node,
    id: generateId('node'),
    identifier: undefined,
    x: node.x + Math.round(by.x),
    y: node.y + Math.round(by.y),
  })),
})

const selectPaths = (state: GlobalState, paths: PathData[]) => {
  state.selectedNodeIds = paths.flatMap(({ id, nodes }) =>
    nodes.map((node) => `${id}:${node.id}`)
  )
  state.selectedSegment = null
}

export const buildShapeActions = (set: ImmerSet) => ({
  // The copies are selected. Tells how many there are.
  duplicatePaths: (glyphId: string, pathIds: string[], by: Point): number => {
    let count = 0
    set((state) => {
      const open = readOpenLayer(state, glyphId)
      const originals =
        open?.layer.paths.filter(
          ({ id, nodes }) => pathIds.includes(id) && nodes.length > 0
        ) ?? []
      if (!open || originals.length === 0) return
      const { fontData, glyph, layer } = open
      // Copies of one contour are known by their id in all masters.
      const ids = originals.map(() => generateId('path'))
      const add = (layerId: string, all: PathData[], paths: PathData[]) => {
        const copies = paths.map((path, index) =>
          copyPath(path, ids[index]!, by)
        )
        const after = [...all, ...copies]
        recomputeGlyphSidebearings(writePaths(state, glyphId, layerId, after))
        return { copies, after }
      }
      const others = getKeepsMastersAlike()
        ? listOtherMasters(fontData, glyph, layer)
        : []
      const followed: MasterEdit['layers'] = []
      const missedIds: string[] = []
      for (const other of others) {
        const same = findSameContours(layer, other, originals)
        if (same.paths) {
          const { after } = add(other.id, other.paths, same.paths)
          followed.push({ id: other.id, before: other.paths, after })
        } else if (same.areAlike) {
          missedIds.push(other.id)
        }
      }
      const { copies } = add(layer.id, layer.paths, originals)
      rememberMasterEdit(state, glyphId, others, followed, missedIds)
      selectPaths(state, copies)
      markGlyphDirty(state, glyphId)
      count = copies.length
    })
    return count
  },

  // Clockwise. Each master turns them around their middle there.
  turnPaths: (glyphId: string, pathIds: string[], degrees: number): boolean => {
    let isDone = false
    set((state) => {
      const open = readOpenLayer(state, glyphId)
      const wanted =
        open?.layer.paths.filter(({ id }) => pathIds.includes(id)) ?? []
      if (!open || wanted.length === 0) return
      const { fontData, glyph, layer } = open
      const plan = ({ id, paths: all }: GlyphLayerData, paths: PathData[]) => {
        const kind = getOutlineKind(state, { ...layer, paths: all })
        const turn = startTurn(paths, kind)
        const angle = toAngle((turn?.degrees ?? 0) + degrees)
        const results = turn?.to(angle)
        if (!turn || !results) return null
        const byPath = new Map(
          paths.map((path, index) => [path, results[index]!])
        )
        return {
          results,
          write: () => {
            turn.remember(angle, results)
            writePaths(
              state,
              glyphId,
              id,
              all.map((path) => byPath.get(path) ?? path)
            )
          },
        }
      }
      const own = plan(layer, wanted)
      if (!own) return
      const others = getKeepsMastersAlike()
        ? listOtherMasters(fontData, glyph, layer)
        : []
      const layers = state.fontData!.glyphs[glyphId]!.layers!
      // Told by where they are before anything moves.
      const twins = listTwins(state, glyph, layer, readLayer(layer))
      const twinsOf = new Map(
        [...twins].map(([pathId, found]) => [
          pathId,
          found.map((twin) => ({ ...twin, layer: layers[twin.layer.id]! })),
        ])
      )
      const missedIds: string[] = []
      const followers = others.filter((other) => {
        const same = findSameContours(layer, other, wanted)
        const theirs = same.paths && plan(other, same.paths)
        theirs?.write()
        if (!theirs && same.areAlike) missedIds.push(other.id)
        return theirs
      })
      own.write()
      own.results.forEach((path) => {
        if (path.stroke) reselectPath(state, path)
      })
      matchTwins(state, glyphId, layers[layer.id]!, twinsOf, pathIds)
      const followed = followers.map((other) => {
        const draft = layers[other.id]!
        // The very list that is in the layer afterwards.
        const after = current(draft).paths
        draft.paths = after
        recomputeGlyphSidebearings(draft)
        return { id: other.id, before: other.paths, after }
      })
      recomputeGlyphSidebearings(layers[layer.id]!)
      rememberMasterEdit(state, glyphId, others, followed, missedIds)
      markGlyphDirty(state, glyphId)
      isDone = true
    })
    return isDone
  },
})
