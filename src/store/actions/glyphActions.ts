import { listAllKerningPairs } from '@/lib/kerning/kerningPairSets'
/**
 * Glyph-level store actions: add/delete glyphs, update node positions/types,
 * update glyph metrics.
 */
import { current, original } from 'immer'
import type { StateCreator } from 'zustand'
import type {
  FontData,
  GlyphData,
  GlyphLayerData,
  GlyphMetrics,
  KumikoColor,
  OnCurveNodeType,
  PathNode,
} from '@/domain'
import { listMovedStrokes, placeStrokes } from '@/store/actions/strokeActions'
import { withPromotedIds } from '@/store/promotedPaths'
import { createEmptyGlyph, type NewGlyph } from '@/store/emptyGlyph'
import type { GlobalState } from '@/store/types'
import { areKumikoColorsEqual } from '@/lib/color/kumikoColor'
import type { GlyphSelector } from '@/lib/openTypeFeatures'
import { readRawFeatureVerbatimText } from '@/lib/openTypeFeatures/featureSourceSections'
import { sourceTextStillDescribes } from '@/lib/openTypeFeatures/ufoFeatureText'
import { keepGdefGlyphs } from '@/lib/openTypeFeatures/gdefGlyphs'
import { planMasterBeginning } from '@/lib/glyph/beginningMaster'
import { copyVerticalMetrics } from '@/lib/fontFormats/verticalMetrics'
import { copyTracingImage } from '@/lib/tracingImage/tracingImagePersistence'
import {
  findSourceIdAtLocation,
  getBatchLayer,
} from '@/font/designspaceLocation'
import {
  createBackupLayer,
  deleteBackupLayer,
  duplicateLayer,
  renameBackupLayer,
  promoteBackupToMaster,
} from '@/domain/glyphLayerOps'
import {
  findNode,
  findPath,
  generateId,
  isOffCurveNode,
  isPathEndpointNode,
  setNodeType,
  translateGlyphHorizontally,
  getLayerMetrics,
  recomputeGlyphSidebearings,
  wouldCreateComponentCycle,
} from '@/domain/glyphGeometry'
import {
  clampEditorCursorIndex,
  syncEditorTextFromGlyphIds,
} from '@/store/editorLine'
import {
  activateShownLayer,
  showGlyphLayer,
  showMaster,
} from '@/store/shownLayer'
import { syncFilteredGlyphList } from '@/store/glyphSearch'
import { ensureLoadedActiveLayer, getGlyphLayer } from '@/domain/glyphLayer'
import {
  markGlyphAdded,
  markGlyphDeleted,
  markGlyphsAdded,
  markGlyphsDeleted,
  markGlyphDirty,
  markGlyphsDirty,
  markUiStateDirty,
} from '@/store/dirtyState'
import { createGlyphCopies, insertGlyphIdsAfter } from '@/domain/glyphCopy'

type ImmerSet = Parameters<
  StateCreator<GlobalState, [['zustand/immer', never]], []>
>[0]

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

// Backup layer base name, e.g. "16 Jun, 25 17:08". Same-minute clashes are
// disambiguated downstream (glyphLayerOps).
const backupLayerName = (): string => {
  const now = new Date()
  const day = now.getDate()
  const month = MONTHS[now.getMonth()]
  const year = String(now.getFullYear()).slice(-2)
  const hours = String(now.getHours()).padStart(2, '0')
  const minutes = String(now.getMinutes()).padStart(2, '0')
  return `${day} ${month}, ${year} ${hours}:${minutes}`
}

const renameGlyphSelector = (
  selector: GlyphSelector,
  oldGlyphId: string,
  newGlyphId: string
): GlyphSelector =>
  selector.kind === 'glyph' && selector.glyph === oldGlyphId
    ? { ...selector, glyph: newGlyphId }
    : selector

const METRICS_KEYS = [
  'leftMetricsKey',
  'rightMetricsKey',
  'widthMetricsKey',
] as const

const renameGlyphReferences = (
  fontData: FontData,
  oldGlyphId: string,
  newGlyphId: string
) => {
  const changedGlyphIds = new Set<string>()
  for (const glyph of Object.values(fontData.glyphs)) {
    for (const layer of Object.values(glyph.layers ?? {})) {
      for (const componentRef of [
        ...layer.componentRefs,
        ...(layer.background?.componentRefs ?? []),
      ]) {
        if (componentRef.glyphId === oldGlyphId) {
          componentRef.glyphId = newGlyphId
          changedGlyphIds.add(glyph.id)
        }
      }
    }

    for (const key of METRICS_KEYS) {
      if (glyph[key] === oldGlyphId) {
        glyph[key] = newGlyphId
        changedGlyphIds.add(glyph.id)
      }
    }
  }

  for (const group of fontData.kerningGroups ?? []) {
    group.glyphs = group.glyphs.map((glyphId) =>
      glyphId === oldGlyphId ? newGlyphId : glyphId
    )
  }

  for (const pair of listAllKerningPairs(fontData)) {
    pair.left = renameGlyphSelector(pair.left, oldGlyphId, newGlyphId)
    pair.right = renameGlyphSelector(pair.right, oldGlyphId, newGlyphId)
  }
  changedGlyphIds.delete(oldGlyphId)
  return [...changedGlyphIds]
}

const createRenamedGlyph = (
  glyph: GlyphData,
  oldGlyphId: string,
  newGlyphId: string
): GlyphData => ({
  ...glyph,
  id: newGlyphId,
  name: glyph.name === oldGlyphId ? newGlyphId : glyph.name,
})

const followReplacedLayer = (
  state: GlobalState,
  layerId: string,
  { id, activeLayerId }: GlyphData
) => {
  const wasSelected = state.selectedLayerId === layerId
  if (wasSelected) {
    state.selectedLayerId = activeLayerId ?? null
  }
  activateShownLayer(state, state.fontData)
  if (wasSelected) {
    state.selectedLayerId = state.fontData?.glyphs[id]?.activeLayerId ?? null
  }
}

export const newGlyphLayerId = (state: GlobalState) => {
  const { activeMasterId, fontData, selectedGlyphId, selectedLayerId } = state
  const shown = getGlyphLayer(fontData?.glyphs[selectedGlyphId ?? ''], null)
  const shownMasterId =
    shown && shown.type !== 'master' ? shown.associatedMasterId : shown?.id
  return activeMasterId ?? shownMasterId ?? selectedLayerId ?? 'public.default'
}

// Searching a draft again for each node of a whole glyph is slow.
const createNodeLookup = (layer: GlyphLayerData) => {
  const nodesByPathId = new Map<string, Map<string, PathNode>>()
  return (pathId: string, nodeId: string) => {
    let nodes = nodesByPathId.get(pathId)
    if (!nodes) {
      nodes = new Map()
      for (const node of findPath(layer, pathId)?.nodes ?? []) {
        if (!nodes.has(node.id)) {
          nodes.set(node.id, node)
        }
      }
      nodesByPathId.set(pathId, nodes)
    }
    return nodes.get(nodeId)
  }
}

export const buildGlyphActions = (set: ImmerSet) => ({
  deleteGlyphs: (glyphIds: string[]) =>
    set((state) => {
      const fontData = state.fontData
      const deletedIds = new Set(glyphIds.filter((id) => fontData?.glyphs[id]))
      if (!fontData || deletedIds.size === 0) {
        return
      }

      for (const glyphId of deletedIds) {
        delete fontData.glyphs[glyphId]
      }
      markGlyphsDeleted(state, [...deletedIds])
      const features = fontData.openTypeFeatures
      const sourceText = features && readRawFeatureVerbatimText(features)
      // A hand-written file is kept as long as it says what the project holds.
      if (
        features?.gdef &&
        !(sourceText && sourceTextStillDescribes(current(features), sourceText))
      ) {
        features.gdef = keepGdefGlyphs(current(features.gdef), (glyphs) =>
          glyphs.some((id) => deletedIds.has(id))
            ? glyphs.filter((id) => !deletedIds.has(id))
            : glyphs
        )
      }
      if (fontData.glyphOrder) {
        fontData.glyphOrder = fontData.glyphOrder.filter(
          (id) => !deletedIds.has(id)
        )
      }
      const removedBeforeActive = state.editorGlyphIds
        .slice(0, state.editorActiveGlyphIndex)
        .filter((id) => deletedIds.has(id)).length
      state.editorGlyphIds = state.editorGlyphIds.filter(
        (id) => !deletedIds.has(id)
      )
      syncEditorTextFromGlyphIds(state)
      state.editorTextCursorIndex = clampEditorCursorIndex(
        state,
        state.editorTextCursorIndex
      )
      if (state.selectedGlyphId && deletedIds.has(state.selectedGlyphId)) {
        const fallbackGlyphId =
          state.editorGlyphIds[Math.max(0, state.editorTextCursorIndex - 1)] ??
          state.editorGlyphIds[0] ??
          Object.keys(fontData.glyphs)[0] ??
          null
        state.selectedGlyphId = fallbackGlyphId
        activateShownLayer(state, fontData)
        state.editorActiveGlyphIndex = Math.max(
          0,
          state.editorGlyphIds.indexOf(fallbackGlyphId ?? '')
        )
      } else {
        state.editorActiveGlyphIndex -= removedBeforeActive
      }
      state.selectedNodeIds = []
      state.selectedSegment = null
      state.selectedGuideline = null
      syncFilteredGlyphList(state)
    }),

  renameGlyph: (oldGlyphId: string, newGlyphId: string) => {
    let renamed = false
    let projectId: string | null = null
    set((state) => {
      projectId = state.projectId
      const fontData = state.fontData
      const glyph = fontData?.glyphs[oldGlyphId]
      const trimmedNewGlyphId = newGlyphId.trim()
      if (
        !fontData ||
        !glyph ||
        !trimmedNewGlyphId ||
        oldGlyphId === trimmedNewGlyphId ||
        fontData.glyphs[trimmedNewGlyphId]
      ) {
        return
      }

      // The renamed copy is frozen, so its references to itself go first.
      const changedGlyphIds = renameGlyphReferences(
        fontData,
        oldGlyphId,
        trimmedNewGlyphId
      )
      const renamedGlyph = createRenamedGlyph(
        current(glyph),
        oldGlyphId,
        trimmedNewGlyphId
      )
      delete fontData.glyphs[oldGlyphId]
      fontData.glyphs[trimmedNewGlyphId] = renamedGlyph
      fontData.glyphOrder = (
        fontData.glyphOrder ?? Object.keys(fontData.glyphs)
      )
        .filter((glyphId) => glyphId !== trimmedNewGlyphId)
        .map((glyphId) =>
          glyphId === oldGlyphId ? trimmedNewGlyphId : glyphId
        )
      if (!fontData.glyphOrder.includes(trimmedNewGlyphId)) {
        fontData.glyphOrder.push(trimmedNewGlyphId)
      }

      state.editorGlyphIds = state.editorGlyphIds.map((glyphId) =>
        glyphId === oldGlyphId ? trimmedNewGlyphId : glyphId
      )
      syncEditorTextFromGlyphIds(state)
      if (state.selectedGlyphId === oldGlyphId) {
        state.selectedGlyphId = trimmedNewGlyphId
      }
      markGlyphDeleted(state, oldGlyphId)
      markGlyphAdded(state, trimmedNewGlyphId)
      markGlyphsDirty(state, changedGlyphIds)
      syncFilteredGlyphList(state)
      renamed = true
    })
    if (renamed && projectId) {
      copyTracingImage(projectId, oldGlyphId, newGlyphId.trim()).catch(
        console.warn
      )
    }
    return renamed
  },

  setGlyphColor: (glyphId: string, color: KumikoColor | null) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      if (!glyph || areKumikoColorsEqual(glyph.color, color)) {
        return
      }

      glyph.color = color
      markGlyphDirty(state, glyphId)
      syncFilteredGlyphList(state)
    }),

  setLayerColor: (
    glyphId: string,
    layerId: string,
    color: KumikoColor | null
  ) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph?.layers?.[layerId]
      if (!glyph || !layer || areKumikoColorsEqual(layer.color, color)) {
        return
      }

      layer.color = color
      markGlyphDirty(state, glyphId)
      syncFilteredGlyphList(state)
    }),

  pasteGlyphCopies: (
    glyphs: GlyphData[],
    options: { afterGlyphId?: string | null } = {}
  ) => {
    const pastedGlyphIds: string[] = []
    set((state) => {
      if (!state.fontData || glyphs.length === 0) {
        return
      }

      const glyphCopies = createGlyphCopies(
        glyphs,
        Object.keys(state.fontData.glyphs)
      )
      if (glyphCopies.length === 0) {
        return
      }

      const currentGlyphOrder =
        state.fontData.glyphOrder ?? Object.keys(state.fontData.glyphs)
      for (const glyphCopy of glyphCopies) {
        state.fontData.glyphs[glyphCopy.id] = glyphCopy
        pastedGlyphIds.push(glyphCopy.id)
      }
      markGlyphsAdded(state, pastedGlyphIds)
      state.fontData.glyphOrder = insertGlyphIdsAfter(
        currentGlyphOrder,
        pastedGlyphIds,
        options.afterGlyphId
      )

      syncFilteredGlyphList(state)
      state.selectedGlyphId = pastedGlyphIds[0] ?? state.selectedGlyphId
      activateShownLayer(state, state.fontData)
    })
    return pastedGlyphIds
  },

  addGlyphs: (glyphs: Array<NewGlyph & { width?: number }>) => {
    const addedGlyphIds: string[] = []
    set((state) => {
      if (!state.fontData || glyphs.length === 0) {
        return
      }

      const firstLoadedLayer = Object.values(state.fontData.glyphs)
        .map((glyph) => getGlyphLayer(glyph, null))
        .find(Boolean)
      const defaultWidth =
        firstLoadedLayer?.metrics.width ?? state.fontData.unitsPerEm ?? 1000

      for (const glyphInput of glyphs) {
        if (state.fontData.glyphs[glyphInput.id]) {
          continue
        }

        const width = glyphInput.width ?? defaultWidth
        const layerId = newGlyphLayerId(state)
        state.fontData.glyphOrder =
          state.fontData.glyphOrder ?? Object.keys(state.fontData.glyphs)
        state.fontData.glyphs[glyphInput.id] = createEmptyGlyph(
          glyphInput,
          layerId,
          width
        )
        if (!state.fontData.glyphOrder.includes(glyphInput.id)) {
          state.fontData.glyphOrder.push(glyphInput.id)
        }
        addedGlyphIds.push(glyphInput.id)
      }

      if (addedGlyphIds.length === 0) {
        return
      }

      markGlyphsAdded(state, addedGlyphIds)
      syncFilteredGlyphList(state)
      state.selectedGlyphId = addedGlyphIds[0] ?? state.selectedGlyphId
    })
    return addedGlyphIds
  },

  addComponentRef: (glyphId: string, componentGlyphId: string) => {
    let added = false
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const componentGlyph = state.fontData?.glyphs[componentGlyphId]
      if (!glyph || !componentGlyph || !state.fontData) {
        return
      }
      if (
        wouldCreateComponentCycle(
          state.fontData.glyphs,
          glyphId,
          componentGlyphId
        )
      ) {
        return
      }

      const layer = ensureLoadedActiveLayer(glyph)
      if (!layer) {
        return
      }
      layer.componentRefs.push({
        id: generateId('component'),
        glyphId: componentGlyphId,
        x: 0,
        y: 0,
        scaleX: 1,
        scaleY: 1,
        rotation: 0,
      })
      markGlyphDirty(state, glyphId)
      added = true
    })
    return added
  },

  setSelectedLayerId: (id: string | null) =>
    set((state) => {
      showGlyphLayer(state, id)
      markUiStateDirty(state)
    }),

  // Switching master is font-wide; it converges selectedLayerId onto the master
  // (layers are keyed by source id) so overview and editor both follow, and
  // snaps editLocation to the source location (VF generalises this to any point).
  setActiveMasterId: (id: string | null) =>
    set((state) => {
      showMaster(state, id)
      markUiStateDirty(state)
    }),

  setEditLocation: (location: Record<string, number>) =>
    set((state) => {
      const nextLocation = { ...location }
      const sourceId = findSourceIdAtLocation(
        state.fontData,
        nextLocation,
        state.activeMasterId
      )
      state.editLocation = nextLocation
      state.activeMasterId = sourceId
      state.selectedNodeIds = []
      state.selectedSegment = null
      state.selectedGuideline = null
      if (sourceId) {
        state.selectedLayerId = sourceId
        activateShownLayer(state, state.fontData)
      }
      markUiStateDirty(state)
    }),

  updateNodePosition: (
    glyphId: string,
    pathId: string,
    nodeId: string,
    newPos: { x: number; y: number }
  ) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      if (!glyph) {
        return
      }
      const layer = ensureLoadedActiveLayer(glyph)
      if (!layer) {
        return
      }

      const node = findNode(findPath(layer, pathId), nodeId)
      if (!node) {
        return
      }

      node.x = Math.round(newPos.x)
      node.y = Math.round(newPos.y)
      recomputeGlyphSidebearings(layer)
      markGlyphDirty(state, glyphId)
    }),

  updateNodePositions: (
    glyphId: string,
    updates: Array<{
      pathId: string
      nodeId: string
      newPos: { x: number; y: number }
    }>
  ) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      if (!glyph) {
        return
      }
      const layer = ensureLoadedActiveLayer(glyph)
      if (!layer) {
        return
      }

      const strokes = listMovedStrokes(state, layer, updates)
      const findNodeOfLayer = createNodeLookup(layer)
      for (const update of updates) {
        const node = findNodeOfLayer(update.pathId, update.nodeId)
        if (!node) {
          continue
        }

        node.x = Math.round(update.newPos.x)
        node.y = Math.round(update.newPos.y)
      }
      placeStrokes(state, glyph, layer, strokes)
      recomputeGlyphSidebearings(layer)
      markGlyphDirty(state, glyphId)
    }),

  applyBatchNodePositions: (
    batch: Array<{
      glyphId: string
      updates: Array<{
        pathId: string
        nodeId: string
        newPos: { x: number; y: number }
      }>
    }>
  ) =>
    set((state) => {
      for (const { glyphId, updates } of batch) {
        const glyph = state.fontData?.glyphs[glyphId]
        const layer = getBatchLayer(glyph, state.activeMasterId)
        if (!glyph || !layer) {
          continue
        }

        const strokes = listMovedStrokes(state, layer, updates)
        for (const update of updates) {
          const node = findNode(findPath(layer, update.pathId), update.nodeId)
          if (!node) {
            continue
          }

          node.x = Math.round(update.newPos.x)
          node.y = Math.round(update.newPos.y)
        }
        placeStrokes(state, glyph, layer, strokes)
        recomputeGlyphSidebearings(layer)
        markGlyphDirty(state, glyphId)
      }
      // Rebuild the overview list so the glyph grid re-renders with the
      // transformed shapes; it holds glyph references that node mutations
      // would otherwise leave stale.
      syncFilteredGlyphList(state)
    }),

  updateNodeType: (
    glyphId: string,
    pathId: string,
    nodeId: string,
    type: OnCurveNodeType
  ) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      if (!glyph) {
        return
      }
      const layer = ensureLoadedActiveLayer(glyph)
      if (!layer) {
        return
      }

      const path = findPath(layer, pathId)
      const node = findNode(path, nodeId)
      if (node) {
        if (isOffCurveNode(node)) {
          return
        }

        if (type === 'smooth' && path && isPathEndpointNode(path, nodeId)) {
          node.smooth = false
          return
        }

        setNodeType(node, type)
        markGlyphDirty(state, glyphId)
      }
    }),

  updateGlyphMetrics: (glyphId: string, metrics: Partial<GlyphMetrics>) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      if (!glyph) {
        return
      }
      const layer = ensureLoadedActiveLayer(glyph)
      if (!layer) {
        return
      }

      Object.assign(layer.metrics, getLayerMetrics(layer))
      if (typeof metrics.lsb === 'number') {
        const nextLsb = Math.round(metrics.lsb)
        const deltaX = nextLsb - layer.metrics.lsb
        translateGlyphHorizontally(layer, deltaX)
        layer.metrics.width = Math.max(
          0,
          Math.round(layer.metrics.width + deltaX)
        )
        layer.metrics.lsb = nextLsb
      }

      if (typeof metrics.width === 'number') {
        const nextWidth = Math.max(0, Math.round(metrics.width))
        layer.metrics.rsb += nextWidth - layer.metrics.width
        layer.metrics.width = nextWidth
      }

      if (typeof metrics.rsb === 'number') {
        const nextRsb = Math.round(metrics.rsb)
        layer.metrics.width = Math.max(
          0,
          Math.round(layer.metrics.width + nextRsb - layer.metrics.rsb)
        )
        layer.metrics.rsb = nextRsb
      }

      markGlyphDirty(state, glyphId)
    }),

  updateGlyphVerticalMetrics: (
    glyphId: string,
    { height, origin }: { height?: number; origin?: number }
  ) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const layer = glyph && ensureLoadedActiveLayer(glyph)
      if (!layer) {
        return
      }
      const before = layer.verticalMetrics
      const next = {
        ...before,
        ...(height !== undefined && {
          height: Math.max(1, Math.round(height)),
        }),
        ...(origin !== undefined && { origin: Math.round(origin) }),
      }
      if (next.height === before?.height && next.origin === before?.origin) {
        return
      }
      layer.verticalMetrics = next
      markGlyphDirty(state, glyphId)
    }),

  createBackupLayer: (glyphId: string) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      if (!glyph?.layers) {
        return
      }
      state.fontData!.glyphs[glyphId] = createBackupLayer(
        current(glyph),
        backupLayerName()
      )
      markGlyphDirty(state, glyphId)
    }),

  // Fill a sparse master: create the missing master layer for this glyph,
  // seeded from a master that is drawn so it starts as an editable copy.
  createGlyphMasterLayer: (glyphId: string, masterId: string) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      const source = state.fontData?.sources?.[masterId]
      if (!glyph?.layers || !source || glyph.layers[masterId]) {
        return
      }
      const fontData = original(state)!.fontData!
      const { layer: base } = planMasterBeginning(
        fontData.glyphs[glyphId]!,
        fontData,
        masterId
      )
      glyph.layers = glyph.layers ?? {}
      glyph.layers[masterId] = {
        id: masterId,
        name: source.name,
        type: 'master',
        associatedMasterId: masterId,
        paths: structuredClone(base.paths),
        componentRefs: structuredClone(base.componentRefs),
        anchors: structuredClone(base.anchors ?? []),
        guidelines: structuredClone(base.guidelines ?? []),
        metrics: structuredClone(base.metrics),
        ...copyVerticalMetrics(base),
      }
      recomputeGlyphSidebearings(glyph.layers[masterId])
      glyph.layerOrder = [...(glyph.layerOrder ?? []), masterId]
      activateShownLayer(state, state.fontData)
      markGlyphDirty(state, glyphId)
    }),

  duplicateLayer: (glyphId: string, layerId: string) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      if (!glyph?.layers) {
        return
      }
      const sourceName = glyph.layers?.[layerId]?.name ?? 'Master'
      state.fontData!.glyphs[glyphId] = duplicateLayer(
        current(glyph),
        layerId,
        `${sourceName} copy`
      )
      markGlyphDirty(state, glyphId)
    }),

  deleteBackupLayer: (glyphId: string, layerId: string) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      if (!glyph?.layers) {
        return
      }
      const nextGlyph = deleteBackupLayer(current(glyph), layerId)
      state.fontData!.glyphs[glyphId] = nextGlyph
      followReplacedLayer(state, layerId, nextGlyph)
      markGlyphDirty(state, glyphId)
    }),

  renameBackupLayer: (glyphId: string, layerId: string, name: string) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      if (!glyph?.layers) {
        return
      }
      const nextGlyph = renameBackupLayer(current(glyph), layerId, name)
      state.fontData!.glyphs[glyphId] = nextGlyph
      followReplacedLayer(state, layerId, nextGlyph)
      markGlyphDirty(state, glyphId)
    }),

  promoteBackupToMaster: (glyphId: string, layerId: string) =>
    set((state) => {
      const glyph = state.fontData?.glyphs[glyphId]
      if (!glyph?.layers) {
        return
      }
      const before = current(glyph)
      const nextGlyph = promoteBackupToMaster(
        before,
        layerId,
        backupLayerName()
      )
      const master = nextGlyph.layers?.[nextGlyph.activeLayerId ?? '']
      if (nextGlyph !== before && master) {
        master.paths = withPromotedIds(master, before.layers?.[master.id])
      }
      state.fontData!.glyphs[glyphId] = nextGlyph
      followReplacedLayer(state, layerId, nextGlyph)
      state.selectedNodeIds = []
      state.selectedSegment = null
      state.selectedGuideline = null
      markGlyphDirty(state, glyphId)
    }),
})
