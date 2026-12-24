// Edits of whole contours that other masters repeat.
import type { StateCreator } from 'zustand'
import type { PathData } from '@/domain'
import { generateId, recomputeGlyphSidebearings } from '@/domain/glyphGeometry'
import { listOtherMasters } from '@/font/fittingLayers'
import type { Point } from '@/lib/curves/bezier'
import { findSameContours } from '@/lib/masters/sameContours'
import { getKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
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
})
