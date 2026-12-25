/**
 * Path-level store actions: create, modify, delete paths and nodes,
 * connect/reconnect open paths, convert segments.
 */
import { original } from 'immer'
import type { StateCreator } from 'zustand'
import {
  buildBooleanOperationPaths,
  type PathBooleanOperation,
  withWholeShapes,
} from '@/lib/pathBooleanOperations'
import type { OutlineOffsetOptions } from '@/lib/outlineOffset'
import { readContour } from '@/lib/curves/contour'
import { deleteNodesKeepingShape } from '@/lib/curves/deleteNodes'
import {
  insertPoint,
  lineToCurve,
  type CurvePlace,
} from '@/lib/curves/insertPoint'
import {
  listGlyphFaults,
  planGlyphFix,
  touchesLocked,
} from '@/lib/qualityCheck/glyphFaults'
import type { MasterRepair } from '@/lib/masters/repairMasters'
import {
  editGlyphCurves,
  type CurveCommand,
  type CurveSelection,
} from '@/lib/curves/editGlyphCurves'
import { keepStroke } from '@/lib/strokes/reshapeStroke'
import type { StrokeWeight } from '@/lib/strokes/strokeDefaults'
import type { PathData, PathNode } from '@/domain'
import type {
  CurveEditResult,
  GlobalState,
  GlyphPathReplacement,
  OutlineEdit,
} from '@/store/types'
import {
  findPath,
  generateId,
  isOffCurveNode,
  isOnCurveNode,
  isPathEndpointNode,
  orientOpenPathNodesForConnection,
  recomputeGlyphSidebearings,
  reverseNodes,
} from '@/domain/glyphGeometry'
import { ensureLoadedActiveLayer, getGlyphLayer } from '@/domain/glyphLayer'
import { getBatchLayer } from '@/font/designspaceLocation'
import { getKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { pairNearestEndpoints, performReconnect } from '@/domain/reconnectNodes'
import { emboldenLayer } from '@/store/actions/strokeActions'
import { pickLayerLocks, useContourLocks } from '@/store/contourLocks'
import { syncFilteredGlyphList } from '@/store/glyphSearch'
import { markGlyphDirty, markGlyphsDirty } from '@/store/dirtyState'
import {
  editPaths,
  repairMasters,
  revertOtherMasters,
  writeMasters,
} from '@/store/masterEdits'

type ImmerSet = Parameters<
  StateCreator<GlobalState, [['zustand/immer', never]], []>
>[0]

const isHandleNode = (node: PathNode) => isOffCurveNode(node)

const addAttachedHandleIds = (
  path: PathData,
  anchorIndex: number,
  direction: -1 | 1,
  expandedSelection: Set<string>
) => {
  let currentIndex = anchorIndex

  while (true) {
    currentIndex += direction

    if (currentIndex < 0 || currentIndex >= path.nodes.length) {
      if (!path.closed) {
        return
      }
      currentIndex = direction > 0 ? 0 : path.nodes.length - 1
    }

    if (currentIndex === anchorIndex) {
      return
    }

    const node = path.nodes[currentIndex]
    if (!node || !isHandleNode(node)) {
      return
    }

    expandedSelection.add(node.id)
  }
}

const expandSelectionWithAttachedHandles = (
  path: PathData,
  selectedNodeIds: Set<string>
) => {
  const expandedSelection = new Set(selectedNodeIds)

  path.nodes.forEach((node, index) => {
    if (!selectedNodeIds.has(node.id) || isHandleNode(node)) {
      return
    }

    addAttachedHandleIds(path, index, -1, expandedSelection)
    addAttachedHandleIds(path, index, 1, expandedSelection)
  })

  return expandedSelection
}

const withoutNodes = (path: PathData, nodeIds: Set<string>) => {
  const expandedNodeIds = expandSelectionWithAttachedHandles(path, nodeIds)
  const nodes = path.nodes.filter((node) => !expandedNodeIds.has(node.id))
  return nodes.length < path.nodes.length ? { ...path, nodes } : path
}

// Only points that the layer still has.
const groupByPath = (
  state: GlobalState,
  glyphId: string,
  selectedNodeIds: string[]
) => {
  const layer = getGlyphLayer(state.fontData?.glyphs[glyphId], null)
  const selected = new Set(selectedNodeIds)
  const selectedByPath = new Map<string, Set<string>>()
  for (const { id: pathId, nodes } of layer?.paths ?? []) {
    const nodeIds = nodes.flatMap(({ id }) =>
      selected.has(`${pathId}:${id}`) ? [id] : []
    )
    if (nodeIds.length > 0) selectedByPath.set(pathId, new Set(nodeIds))
  }
  return selectedByPath
}

// Imported outlines have ids like p0 and p1, so ids alone show no change.
export const hasSameOutlines = (left: PathData[], right: PathData[]) =>
  left.length === right.length &&
  left.every((path, index) => {
    const other = right[index]!
    return (
      path.id === other.id &&
      path.closed === other.closed &&
      path.nodes.length === other.nodes.length &&
      path.nodes.every((node, nodeIndex) => {
        const { x, y, kind } = other.nodes[nodeIndex]!
        return node.x === x && node.y === y && node.kind === kind
      })
    )
  })

export const withNewIds = (paths: PathData[]) =>
  paths.map((path) => ({
    ...path,
    id: generateId('path'),
    nodes: path.nodes.map((node) => ({ ...node, id: generateId('node') })),
  }))

const editPath = (
  paths: PathData[],
  pathId: string,
  edit: (path: PathData) => PathData | null
) => {
  const index = paths.findIndex(({ id }) => id === pathId)
  const path = paths[index] && edit(paths[index])
  return path ? paths.with(index, path) : null
}

interface PathEnd {
  pathId: string
  nodeId: string
}

const connectEnds = (
  paths: PathData[],
  source: PathEnd,
  target: PathEnd
): PathData[] | null => {
  const sourcePath = paths.find(({ id }) => id === source.pathId)
  const targetPath = paths.find(({ id }) => id === target.pathId)
  if (
    !sourcePath ||
    !targetPath ||
    sourcePath.closed ||
    targetPath.closed ||
    !isPathEndpointNode(sourcePath, source.nodeId) ||
    !isPathEndpointNode(targetPath, target.nodeId)
  ) {
    return null
  }
  if (sourcePath === targetPath) {
    return source.nodeId === target.nodeId
      ? null
      : editPath(paths, source.pathId, (path) => ({ ...path, closed: true }))
  }
  const nodes = [
    ...orientOpenPathNodesForConnection(sourcePath, source.nodeId, 'end'),
    ...orientOpenPathNodesForConnection(targetPath, target.nodeId, 'start'),
  ]
  return paths
    .filter((path) => path !== targetPath)
    .map((path) => (path === sourcePath ? { ...path, nodes } : path))
}

const reconnectOpenPaths = (paths: PathData[], selectedNodeIds: string[]) => {
  const endpoints = selectedNodeIds.flatMap((selectionKey) => {
    const [pathId, nodeId] = selectionKey.split(':')
    const path = paths.find(({ id }) => id === pathId)
    if (!path || path.closed || !pathId || !nodeId) {
      return []
    }
    const index = path.nodes.findIndex((node) => node.id === nodeId)
    if (index !== 0 && index !== path.nodes.length - 1) {
      return []
    }
    const endpoint = index === 0 ? ('start' as const) : ('end' as const)
    return [{ pathId, nodeId, node: path.nodes[index]!, endpoint }]
  })
  let result = paths
  const selection = new Set<string>()
  for (const [source, target] of pairNearestEndpoints(endpoints)) {
    const connected = connectEnds(result, source, target)
    if (connected) {
      result = connected
      selection.add(`${source.pathId}:${source.nodeId}`)
      selection.add(`${source.pathId}:${target.nodeId}`)
    }
  }
  return selection.size > 0
    ? { paths: result, selection: [...selection] }
    : null
}

export const buildPathActions = (set: ImmerSet) => ({
  createPath: (glyphId: string, path: Omit<PathData, 'id'> & { id?: string }) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      if (!glyph || !layer) {
        return
      }

      layer.paths.push({
        ...path,
        id: path.id || generateId('path'),
        nodes: path.nodes.map((node) => ({
          ...node,
          id: node.id || generateId('node'),
        })),
      })
      markGlyphDirty(state, glyphId)
    }),

  replacePathsInGlyphs: (replacements: GlyphPathReplacement[]) => {
    const changedGlyphIds: string[] = []
    set((state) => {
      for (const replacement of replacements) {
        const { glyphId } = replacement
        const layer =
          state.fontData?.glyphs[glyphId]?.layers?.[replacement.layerId]
        if (
          !layer ||
          !hasSameOutlines(layer.paths, replacement.expectedPaths)
        ) {
          continue
        }
        const removed = new Set(replacement.removedPathIds)
        layer.paths = [
          ...layer.paths.filter((path) => !removed.has(path.id)),
          ...withNewIds(replacement.paths),
        ]
        changedGlyphIds.push(glyphId)
      }
      markGlyphsDirty(state, changedGlyphIds)
    })
    return changedGlyphIds
  },

  replacePaths: (
    glyphId: string,
    removedPathIds: string[],
    paths: PathData[],
    remember?: (pathIds: string[]) => void
  ) => {
    const added = withNewIds(paths)
    const pathIds = added.map(({ id }) => id)
    remember?.(pathIds)
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      if (!glyph || !layer) {
        return
      }

      const removed = new Set(removedPathIds)
      layer.paths = [
        ...layer.paths.filter((path) => !removed.has(path.id)),
        ...added,
      ]
      state.selectedNodeIds = []
      state.selectedSegment = null
      markGlyphDirty(state, glyphId)
    })
    return pathIds
  },

  appendNodesToPath: (
    glyphId: string,
    pathId: string,
    nodes: PathNode[],
    prepend = false
  ) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      const path = layer ? findPath(layer, pathId) : undefined
      if (!path) {
        return
      }

      const normalizedNodes = nodes.map((node) => ({
        ...node,
        id: node.id || generateId('node'),
      }))

      path.nodes = prepend
        ? [...normalizedNodes, ...path.nodes]
        : [...path.nodes, ...normalizedNodes]
      markGlyphDirty(state, glyphId)
    }),

  insertPoint: (
    glyphId: string,
    pathId: string,
    place: CurvePlace,
    pull?: { x: number; y: number }
  ) => {
    let nodeId: string | null = null
    set((state) => {
      editPaths(state, glyphId, (paths, isOpenLayer) =>
        editPath(paths, pathId, (path) => {
          const inserted = insertPoint(
            path,
            place,
            // Moving a point is up to each master.
            pull && !isOpenLayer ? { x: 0, y: 0 } : pull
          )
          if (isOpenLayer) nodeId = inserted?.nodeId ?? null
          return inserted?.path ?? null
        })
      )
    })
    return nodeId
  },

  // For each path, the open pieces that take its place.
  cutPaths: (
    glyphId: string,
    cut: (
      path: PathData
    ) => { pieces: PathData[]; selectedNodeIds: string[] } | null
  ) => {
    const selection: string[] = []
    set((state) => {
      editPaths(state, glyphId, (paths, isOpenLayer) => {
        let isCut = false
        const result = paths.flatMap((path) => {
          const { pieces = [], selectedNodeIds = [] } = cut(path) ?? {}
          const whole = pieces.filter((piece) => piece.nodes.length > 1)
          if (whole.length === 0) return path
          isCut = true
          if (isOpenLayer) selection.push(...selectedNodeIds)
          return whole
        })
        return isCut ? result : null
      })
      if (selection.length > 0) state.selectedSegment = null
    })
    return selection
  },

  closePath: (glyphId: string, pathId: string) =>
    set((state) => {
      editPaths(state, glyphId, (paths) =>
        editPath(paths, pathId, (path) =>
          path.closed || path.nodes.length < 2
            ? null
            : { ...path, closed: true }
        )
      )
    }),

  connectOpenPaths: (
    glyphId: string,
    sourcePathId: string,
    sourceNodeId: string,
    targetPathId: string,
    targetNodeId: string
  ) => {
    let nodeIds: string[] | null = null
    set((state) => {
      editPaths(state, glyphId, (paths, isOpenLayer) => {
        const connected = connectEnds(
          paths,
          { pathId: sourcePathId, nodeId: sourceNodeId },
          { pathId: targetPathId, nodeId: targetNodeId }
        )
        if (connected && isOpenLayer) {
          nodeIds = connected
            .find(({ id }) => id === sourcePathId)!
            .nodes.map(({ id }) => id)
        }
        return connected
      })
    })
    return nodeIds ? { pathId: sourcePathId, nodeIds } : null
  },

  reconnectSelectedNodes: (glyphId: string, selectedNodeIds: string[]) => {
    let nextSelection: string[] = []
    set((state) => {
      if (selectedNodeIds.length < 2) {
        return
      }
      const reconnect = (paths: PathData[], isOpenLayer: boolean) => {
        const layer = { paths }
        const closedSelection = performReconnect(layer, selectedNodeIds)
        const result =
          closedSelection.length > 0
            ? { paths: layer.paths, selection: closedSelection }
            : reconnectOpenPaths(paths, selectedNodeIds)
        if (isOpenLayer) nextSelection = result?.selection ?? []
        return result?.paths ?? null
      }
      if (editPaths(state, glyphId, reconnect, { mustMatchShape: true })) {
        state.selectedNodeIds = nextSelection
        state.selectedSegment = null
      }
    })
    return nextSelection
  },

  applyPathBooleanOperation: (
    glyphId: string,
    pathIds: string[],
    operation: PathBooleanOperation
  ) => {
    let nextSelection: string[] = []
    set((state) => {
      const picked = new Set(pathIds)
      const combine = (paths: PathData[], isOpenLayer: boolean) => {
        const closedPicked = paths.filter(
          (path) => path.closed && picked.has(path.id)
        )
        if (closedPicked.length < 2) {
          return null
        }
        const isSelected = withWholeShapes(paths, [...picked])
        const combined = buildBooleanOperationPaths(
          paths.filter((path) => path.closed && isSelected.has(path.id)),
          operation
        )
        if (combined.length === 0) {
          return null
        }
        if (isOpenLayer) {
          nextSelection = combined.flatMap((path) =>
            path.nodes.map((node) => `${path.id}:${node.id}`)
          )
        }
        const first = paths.findIndex((path) => isSelected.has(path.id))
        return [
          ...paths.slice(0, first),
          ...combined,
          ...paths.slice(first).filter((path) => !isSelected.has(path.id)),
        ]
      }
      if (editPaths(state, glyphId, combine, { mustMatchShape: true })) {
        state.selectedNodeIds = nextSelection
        state.selectedSegment = null
      }
    })
    return nextSelection
  },

  // Embolden/thin the whole glyph outline by offsetting every contour along its
  // outward normal. Positive distance grows ink, negative shrinks it. Without
  // cleanup, node ids are preserved (interpolation-safe); with cleanup, contours
  // are rebuilt to resolve overlaps so selection is dropped.
  applyOutlineOffset: (
    glyphId: string,
    distance: number,
    options: OutlineOffsetOptions = {}
  ) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      if (!glyph || !layer || !Number.isFinite(distance) || distance === 0) {
        return
      }

      const result = emboldenLayer(state, glyph, layer, distance, options)
      if (!result) {
        return
      }

      // Only a rebuild changes node ids, which would invalidate the selection.
      if (result.rebuilt) {
        state.selectedNodeIds = []
        state.selectedSegment = null
      }
      markGlyphDirty(state, glyphId)
    }),

  applyBatchOutlineOffset: (
    glyphIds: string[],
    distance: number,
    options: OutlineOffsetOptions = {}
  ) =>
    set((state) => {
      if (!Number.isFinite(distance) || distance === 0) {
        return
      }

      let didOffset = false
      for (const glyphId of glyphIds) {
        const glyph = state.fontData?.glyphs[glyphId]
        const layer = getBatchLayer(glyph, state.activeMasterId)
        if (!glyph || !layer) {
          continue
        }

        if (!emboldenLayer(state, glyph, layer, distance, options)) {
          continue
        }

        markGlyphDirty(state, glyphId)
        didOffset = true
      }

      if (!didOffset) {
        return
      }
      state.selectedNodeIds = []
      state.selectedSegment = null
      // Refresh the overview grid so transformed shapes re-render.
      syncFilteredGlyphList(state)
    }),

  convertLineSegmentToCurve: (
    glyphId: string,
    pathId: string,
    startNodeId: string,
    endNodeId: string
  ) => {
    let handleIds: string[] = []
    set((state) => {
      const isConverted = editPaths(state, glyphId, (paths, isOpenLayer) =>
        editPath(paths, pathId, (path) => {
          const curve = lineToCurve(path, startNodeId, endNodeId)
          if (isOpenLayer) handleIds = curve?.handleIds ?? []
          return curve?.path ?? null
        })
      )
      if (isConverted) state.selectedSegment = null
    })
    return handleIds
  },

  reversePaths: (glyphId: string, pathIds: string[]) =>
    set((state) => {
      const isSelected = new Set(pathIds)
      const isReversible = ({ id, nodes }: PathData) =>
        isSelected.has(id) && nodes.length > 1
      const isReversed = editPaths(state, glyphId, (paths) =>
        paths.some(isReversible)
          ? paths.map((path) =>
              isReversible(path)
                ? keepStroke(path, reverseNodes(path.nodes, path.closed))
                : path
            )
          : null
      )
      if (isReversed) state.selectedSegment = null
    }),

  // Rotate a closed contour so the given on-curve node becomes its start
  // point. Pure reorder — the shape is unchanged. Consistent start points
  // keep contours interpolation-compatible across masters.
  setStartPoint: (glyphId: string, pathId: string, nodeId: string) =>
    set((state) => {
      const isMoved = editPaths(state, glyphId, (paths) =>
        editPath(paths, pathId, (path) => {
          const index = path.nodes.findIndex((node) => node.id === nodeId)
          return path.closed && index > 0 && !isHandleNode(path.nodes[index]!)
            ? keepStroke(path, [
                ...path.nodes.slice(index),
                ...path.nodes.slice(0, index),
              ])
            : null
        })
      )
      if (isMoved) state.selectedSegment = null
    }),

  // Tells whether the fault was still there to fix.
  fixOutlineFault: (glyphId: string, faultId: string) => {
    let isFixed = false
    set((state) => {
      const { fontData } = original(state)!
      const glyph = fontData?.glyphs[glyphId]
      const fault = listGlyphFaults(fontData, glyph).find(
        ({ id }) => id === faultId
      )
      const plan =
        fault &&
        planGlyphFix(fontData, glyph, fault, {
          isOnlyHere: !getKeepsMastersAlike(),
        })
      const locks = pickLayerLocks(useContourLocks.getState(), state, glyphId)
      if (!plan || touchesLocked(plan, locks)) return
      isFixed = true
      writeMasters(state, glyphId, plan)
      state.selectedNodeIds = []
      state.selectedSegment = null
    })
    return isFixed
  },

  deleteSelectedNodes: (
    glyphId: string,
    selectedNodeIds: string[],
    isOnlyHere = false
  ) =>
    set((state) => {
      const selectedByPath = groupByPath(state, glyphId, selectedNodeIds)
      if (selectedByPath.size === 0) {
        return
      }
      editPaths(
        state,
        glyphId,
        (paths) =>
          paths
            .map((path) => {
              const nodeIds = selectedByPath.get(path.id)
              return nodeIds ? withoutNodes(path, nodeIds) : path
            })
            .filter((path) => path.nodes.length > 0),
        { isOnlyHere }
      )
      state.selectedNodeIds = []
      state.selectedSegment = null
    }),

  deleteSelectedNodesKeepingShape: (
    glyphId: string,
    selectedNodeIds: string[]
  ) =>
    set((state) => {
      const selectedByPath = groupByPath(state, glyphId, selectedNodeIds)
      if (selectedByPath.size === 0) {
        return
      }
      const layer = editPaths(state, glyphId, (paths) =>
        paths
          .flatMap((path) => {
            const nodeIds = selectedByPath.get(path.id)
            if (!nodeIds) {
              return path
            }
            const contour = path.nodes.some(isOnCurveNode)
              ? readContour(path)
              : null
            return contour
              ? (deleteNodesKeepingShape(contour, nodeIds) ?? [])
              : withoutNodes(path, nodeIds)
          })
          .filter((path) => path.nodes.length > 0)
      )
      if (layer) recomputeGlyphSidebearings(layer)
      state.selectedNodeIds = []
      state.selectedSegment = null
    }),

  revertOtherMasters: () => set(revertOtherMasters),

  forgetMasterEdit: () =>
    set((state) => {
      state.masterEdit = null
    }),

  repairMasters: (glyphId: string, weights?: Record<string, StrokeWeight>) => {
    let repair: MasterRepair | null = null
    set((state) => {
      repair = repairMasters(state, glyphId, weights)
    })
    return repair as MasterRepair | null
  },

  // With a selection, though it may be empty, the open layer; else the master
  // of each glyph.
  editCurves: (
    glyphIds: string[],
    command: CurveCommand,
    selection?: CurveSelection
  ): CurveEditResult => {
    const result: CurveEditResult = {
      glyphs: 0,
      changed: 0,
      removed: 0,
      smoothed: 0,
      otherLayers: 0,
    }
    set((state) => {
      const { fontData, activeMasterId } = original(state)!
      const changedGlyphIds: string[] = []
      for (const glyphId of new Set(glyphIds)) {
        const glyph = fontData?.glyphs[glyphId]
        const layer = selection
          ? getGlyphLayer(glyph, null)
          : getBatchLayer(glyph, activeMasterId)
        const edit =
          glyph && layer
            ? editGlyphCurves(
                glyph,
                layer,
                command,
                selection,
                // The overview does not show the switch.
                !selection || getKeepsMastersAlike()
              )
            : null
        if (!edit) {
          continue
        }
        for (const [layerId, paths] of Object.entries(edit.paths)) {
          const changed = state.fontData!.glyphs[glyphId]!.layers![layerId]!
          changed.paths = paths
          recomputeGlyphSidebearings(changed)
        }
        result.glyphs += 1
        result.changed += edit.changed
        result.removed += edit.removed
        result.smoothed += edit.smoothed
        result.otherLayers += edit.otherLayers
        changedGlyphIds.push(glyphId)
      }
      if (changedGlyphIds.length === 0) {
        return
      }

      markGlyphsDirty(state, changedGlyphIds)
      const openGlyph = state.fontData?.glyphs[changedGlyphIds[0]!]
      const left = new Set(
        selection
          ? getGlyphLayer(openGlyph, null)?.paths.flatMap(({ id, nodes }) =>
              nodes.map((node) => `${id}:${node.id}`)
            )
          : []
      )
      state.selectedNodeIds = state.selectedNodeIds.filter((key) =>
        left.has(key)
      )
      if (command !== 'balance') {
        state.selectedSegment = null
      }
      if (!selection) {
        syncFilteredGlyphList(state)
      }
    })
    return result
  },
  applyOutlineEdits: (
    edits: OutlineEdit[],
    selectedNodeIds?: string[]
  ): string[] => {
    const changedGlyphIds: string[] = []
    set((state) => {
      const { fontData } = original(state)!
      for (const { glyphId, layers } of edits) {
        const now = fontData?.glyphs[glyphId]?.layers
        const entries = Object.entries(layers)
        // Masters change together or not at all.
        if (entries.some(([id, { from }]) => now?.[id]?.paths !== from)) {
          continue
        }
        for (const [layerId, { to }] of entries) {
          const layer = state.fontData!.glyphs[glyphId]!.layers![layerId]!
          layer.paths = to
          recomputeGlyphSidebearings(layer)
        }
        changedGlyphIds.push(glyphId)
      }
      if (changedGlyphIds.length === 0) {
        return
      }
      markGlyphsDirty(state, changedGlyphIds)
      state.selectedNodeIds = selectedNodeIds ?? []
      state.selectedSegment = null
      if (!selectedNodeIds) {
        syncFilteredGlyphList(state)
      }
    })
    return changedGlyphIds
  },
})
