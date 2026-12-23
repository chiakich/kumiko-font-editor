/**
 * Path-level store actions: create, modify, delete paths and nodes,
 * connect/reconnect open paths, convert segments.
 */
import { current, original } from 'immer'
import type { StateCreator } from 'zustand'
import {
  buildBooleanOperationPaths,
  type PathBooleanOperation,
  withWholeShapes,
} from '@/lib/pathBooleanOperations'
import {
  offsetGlyphPaths,
  type OutlineOffsetOptions,
} from '@/lib/outlineOffset'
import { readContour } from '@/lib/curves/contour'
import { deleteNodesKeepingShape } from '@/lib/curves/deleteNodes'
import {
  editGlyphCurves,
  type CurveCommand,
  type CurveSelection,
} from '@/lib/curves/editGlyphCurves'
import type { GlyphLayerData, PathData, PathNode } from '@/domain'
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
  lerp,
  orientOpenPathNodesForConnection,
  recomputeGlyphSidebearings,
  reverseNodes,
} from '@/domain/glyphGeometry'
import { ensureLoadedActiveLayer, getGlyphLayer } from '@/domain/glyphLayer'
import { getBatchLayer } from '@/font/designspaceLocation'
import { pairNearestEndpoints, performReconnect } from '@/domain/reconnectNodes'
import { syncFilteredGlyphList } from '@/store/glyphSearch'
import { markGlyphDirty, markGlyphsDirty } from '@/store/dirtyState'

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
  return {
    ...path,
    nodes: path.nodes.filter((node) => !expandedNodeIds.has(node.id)),
  }
}

// Only points that the layer still has.
const groupByPath = (layer: GlyphLayerData, selectedNodeIds: string[]) => {
  const selected = new Set(selectedNodeIds)
  const selectedByPath = new Map<string, Set<string>>()
  for (const { id: pathId, nodes } of layer.paths) {
    const nodeIds = nodes.flatMap(({ id }) =>
      selected.has(`${pathId}:${id}`) ? [id] : []
    )
    if (nodeIds.length > 0) selectedByPath.set(pathId, new Set(nodeIds))
  }
  return selectedByPath
}

// Imported outlines have ids like p0 and p1, so ids alone show no change.
const hasSameOutlines = (left: PathData[], right: PathData[]) =>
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
    paths: PathData[]
  ) => {
    const added = withNewIds(paths)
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
    return added.map((path) => path.id)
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

  replacePathNodes: (
    glyphId: string,
    pathId: string,
    startNodeId: string,
    endNodeId: string,
    nodes: PathNode[]
  ) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      const path = layer ? findPath(layer, pathId) : undefined
      if (!path) {
        return
      }

      const startIndex = path.nodes.findIndex((node) => node.id === startNodeId)
      const endIndex = path.nodes.findIndex((node) => node.id === endNodeId)
      if (startIndex < 0 || endIndex < 0 || startIndex > endIndex) {
        return
      }

      const normalizedNodes = nodes.map((node) => ({
        ...node,
        id: node.id || generateId('node'),
      }))

      path.nodes = [
        ...path.nodes.slice(0, startIndex),
        ...normalizedNodes,
        ...path.nodes.slice(endIndex + 1),
      ]
      markGlyphDirty(state, glyphId)
    }),

  replacePathWithOpenPieces: (
    glyphId: string,
    pathId: string,
    pieces: Array<Omit<PathData, 'id'> & { id?: string }>
  ) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      if (!glyph || !layer || pieces.length === 0) {
        return
      }

      const pathIndex = layer.paths.findIndex((path) => path.id === pathId)
      if (pathIndex < 0) {
        return
      }

      const normalizedPieces = pieces
        .map((piece) => ({
          ...piece,
          id: piece.id || generateId('path'),
          closed: piece.closed,
          nodes: piece.nodes.map((node) => ({
            ...node,
            id: node.id || generateId('node'),
          })),
        }))
        .filter((piece) => piece.nodes.length > 1)

      if (normalizedPieces.length === 0) {
        return
      }

      layer.paths.splice(pathIndex, 1, ...normalizedPieces)
      state.selectedSegment = null
      markGlyphDirty(state, glyphId)
    }),

  closePath: (glyphId: string, pathId: string) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      const path = layer ? findPath(layer, pathId) : undefined
      if (!path || path.closed || path.nodes.length < 2) {
        return
      }

      path.closed = true
      markGlyphDirty(state, glyphId)
    }),

  connectOpenPaths: (
    glyphId: string,
    sourcePathId: string,
    sourceNodeId: string,
    targetPathId: string,
    targetNodeId: string
  ) => {
    let result: { pathId: string; nodeIds: string[] } | null = null

    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      const sourcePath = layer ? findPath(layer, sourcePathId) : undefined
      const targetPath = layer ? findPath(layer, targetPathId) : undefined
      if (
        !glyph ||
        !layer ||
        !sourcePath ||
        !targetPath ||
        sourcePath.closed ||
        targetPath.closed ||
        !isPathEndpointNode(sourcePath, sourceNodeId) ||
        !isPathEndpointNode(targetPath, targetNodeId)
      ) {
        return
      }

      if (sourcePathId === targetPathId) {
        if (sourceNodeId === targetNodeId) {
          return
        }
        sourcePath.closed = true
        result = {
          pathId: sourcePathId,
          nodeIds: sourcePath.nodes.map((node) => node.id),
        }
        markGlyphDirty(state, glyphId)
        return
      }

      const sourceNodes = orientOpenPathNodesForConnection(
        sourcePath,
        sourceNodeId,
        'end'
      )
      const targetNodes = orientOpenPathNodesForConnection(
        targetPath,
        targetNodeId,
        'start'
      )

      sourcePath.nodes = [...sourceNodes, ...targetNodes]
      sourcePath.closed = false
      layer.paths = layer.paths.filter((path) => path.id !== targetPathId)

      result = {
        pathId: sourcePathId,
        nodeIds: sourcePath.nodes.map((node) => node.id),
      }
      markGlyphDirty(state, glyphId)
    })

    return result
  },

  reconnectSelectedNodes: (glyphId: string, selectedNodeIds: string[]) => {
    let nextSelection: string[] = []

    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      if (!glyph || !layer || selectedNodeIds.length < 2) {
        return
      }

      // ── Try closed-path reconnection first ──────────────────────────────
      const closedReconnectSelection = performReconnect(layer, selectedNodeIds)
      if (closedReconnectSelection.length > 0) {
        nextSelection = closedReconnectSelection
        state.selectedNodeIds = nextSelection
        state.selectedSegment = null
        markGlyphDirty(state, glyphId)
        return
      }

      // ── Fall back to open-path endpoint pairing ─────────────────────────
      const endpoints = selectedNodeIds.flatMap((selectionKey) => {
        const [pathId, nodeId] = selectionKey.split(':')
        const path = pathId ? findPath(layer, pathId) : undefined
        if (!path || path.closed || !nodeId) {
          return []
        }

        const nodeIndex = path.nodes.findIndex((node) => node.id === nodeId)
        if (nodeIndex !== 0 && nodeIndex !== path.nodes.length - 1) {
          return []
        }

        const node = path.nodes[nodeIndex]
        return [
          {
            pathId,
            nodeId,
            node,
            endpoint: nodeIndex === 0 ? ('start' as const) : ('end' as const),
          },
        ]
      })

      const pairs = pairNearestEndpoints(endpoints)
      if (pairs.length === 0) {
        return
      }

      const selectedAfterReconnect: string[] = []
      for (const [source, target] of pairs) {
        const sourcePath = findPath(layer, source.pathId)
        const targetPath = findPath(layer, target.pathId)
        if (
          !sourcePath ||
          !targetPath ||
          sourcePath.closed ||
          targetPath.closed ||
          !isPathEndpointNode(sourcePath, source.nodeId) ||
          !isPathEndpointNode(targetPath, target.nodeId)
        ) {
          continue
        }

        if (source.pathId === target.pathId) {
          if (source.nodeId === target.nodeId) {
            continue
          }
          sourcePath.closed = true
          selectedAfterReconnect.push(
            `${source.pathId}:${source.nodeId}`,
            `${source.pathId}:${target.nodeId}`
          )
          continue
        }

        const sourceNodes = orientOpenPathNodesForConnection(
          sourcePath,
          source.nodeId,
          'end'
        )
        const targetNodes = orientOpenPathNodesForConnection(
          targetPath,
          target.nodeId,
          'start'
        )

        sourcePath.nodes = [...sourceNodes, ...targetNodes]
        sourcePath.closed = false
        layer.paths = layer.paths.filter((path) => path.id !== target.pathId)
        selectedAfterReconnect.push(
          `${source.pathId}:${source.nodeId}`,
          `${source.pathId}:${target.nodeId}`
        )
      }

      if (selectedAfterReconnect.length === 0) {
        return
      }

      nextSelection = Array.from(new Set(selectedAfterReconnect))
      state.selectedNodeIds = nextSelection
      state.selectedSegment = null
      markGlyphDirty(state, glyphId)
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
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      const selectedPathIds = Array.from(new Set(pathIds))
      if (!glyph || !layer || selectedPathIds.length < 2) {
        return
      }

      const closedPathIds = selectedPathIds.filter(
        (pathId) => findPath(layer, pathId)?.closed
      )
      if (closedPathIds.length < 2) {
        return
      }

      const selectedPathIdSet = withWholeShapes(layer.paths, selectedPathIds)
      const selectedPaths = layer.paths.filter(
        (path) => path.closed && selectedPathIdSet.has(path.id)
      )
      const resultPaths = buildBooleanOperationPaths(selectedPaths, operation)
      if (resultPaths.length === 0) {
        return
      }

      const firstSelectedPathIndex = layer.paths.findIndex((path) =>
        selectedPathIdSet.has(path.id)
      )
      layer.paths = layer.paths.filter(
        (path) => !selectedPathIdSet.has(path.id)
      )
      layer.paths.splice(Math.max(0, firstSelectedPathIndex), 0, ...resultPaths)

      nextSelection = resultPaths.flatMap((path) =>
        path.nodes.map((node) => `${path.id}:${node.id}`)
      )
      state.selectedNodeIds = nextSelection
      state.selectedSegment = null
      markGlyphDirty(state, glyphId)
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

      const before = current(layer.paths)
      const { paths, rebuilt } = offsetGlyphPaths(before, distance, options)
      if (paths === before) {
        return
      }

      layer.paths = paths
      // Only a rebuild changes node ids, which would invalidate the selection.
      if (rebuilt) {
        state.selectedNodeIds = []
        state.selectedSegment = null
      }
      recomputeGlyphSidebearings(layer)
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

        const before = current(layer.paths)
        const { paths } = offsetGlyphPaths(before, distance, options)
        if (paths === before) {
          continue
        }

        layer.paths = paths
        recomputeGlyphSidebearings(layer)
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
  ) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      const path = layer ? findPath(layer, pathId) : undefined
      if (!glyph || !path) {
        return
      }

      const startIndex = path.nodes.findIndex((node) => node.id === startNodeId)
      const endIndex = path.nodes.findIndex((node) => node.id === endNodeId)
      if (startIndex < 0 || endIndex !== startIndex + 1) {
        return
      }

      const startNode = path.nodes[startIndex]
      const endNode = path.nodes[endIndex]
      if (isOffCurveNode(startNode) || isOffCurveNode(endNode)) {
        return
      }

      const handle1: PathNode = {
        id: generateId('node'),
        x: Math.round(lerp(startNode.x, endNode.x, 1 / 3)),
        y: Math.round(lerp(startNode.y, endNode.y, 1 / 3)),
        kind: 'offcurve',
      }
      const handle2: PathNode = {
        id: generateId('node'),
        x: Math.round(lerp(startNode.x, endNode.x, 2 / 3)),
        y: Math.round(lerp(startNode.y, endNode.y, 2 / 3)),
        kind: 'offcurve',
      }

      path.nodes = [
        ...path.nodes.slice(0, startIndex),
        { ...startNode, kind: 'oncurve', smooth: true },
        handle1,
        handle2,
        {
          ...endNode,
          kind: 'oncurve',
          segmentType: 'cubic',
          smooth: true,
        },
        ...path.nodes.slice(endIndex + 1),
      ]
      state.selectedSegment = null
      markGlyphDirty(state, glyphId)
    }),

  reversePaths: (glyphId: string, pathIds: string[]) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      const pathIdSet = new Set(pathIds)
      if (!glyph || !layer || pathIdSet.size === 0) {
        return
      }

      let didReverse = false
      for (const path of layer.paths) {
        if (!pathIdSet.has(path.id) || path.nodes.length < 2) {
          continue
        }

        path.nodes = reverseNodes(path.nodes, path.closed)
        didReverse = true
      }

      if (!didReverse) {
        return
      }

      state.selectedSegment = null
      markGlyphDirty(state, glyphId)
    }),

  // Rotate a closed contour so the given on-curve node becomes its start
  // point. Pure reorder — the shape is unchanged. Consistent start points
  // keep contours interpolation-compatible across masters.
  setStartPoint: (glyphId: string, pathId: string, nodeId: string) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      const path = layer?.paths.find((candidate) => candidate.id === pathId)
      if (!path || !path.closed) {
        return
      }

      const index = path.nodes.findIndex((node) => node.id === nodeId)
      if (index <= 0 || isHandleNode(path.nodes[index])) {
        return
      }

      path.nodes = [...path.nodes.slice(index), ...path.nodes.slice(0, index)]
      state.selectedSegment = null
      markGlyphDirty(state, glyphId)
    }),

  deleteSelectedNodes: (glyphId: string, selectedNodeIds: string[]) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      if (!glyph || !layer) {
        return
      }

      const selectedByPath = groupByPath(layer, selectedNodeIds)
      if (selectedByPath.size === 0) {
        return
      }
      layer.paths = layer.paths
        .map((path) => {
          const nodeIds = selectedByPath.get(path.id)
          return nodeIds ? withoutNodes(path, nodeIds) : path
        })
        .filter((path) => path.nodes.length > 0)

      state.selectedNodeIds = []
      state.selectedSegment = null
      markGlyphDirty(state, glyphId)
    }),

  deleteSelectedNodesKeepingShape: (
    glyphId: string,
    selectedNodeIds: string[]
  ) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph ? ensureLoadedActiveLayer(glyph) : undefined
      if (!glyph || !layer) {
        return
      }

      const selectedByPath = groupByPath(layer, selectedNodeIds)
      if (selectedByPath.size === 0) {
        return
      }
      layer.paths = current(layer.paths)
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
      recomputeGlyphSidebearings(layer)
      state.selectedNodeIds = []
      state.selectedSegment = null
      markGlyphDirty(state, glyphId)
    }),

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
            ? editGlyphCurves(glyph, layer, command, selection)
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
