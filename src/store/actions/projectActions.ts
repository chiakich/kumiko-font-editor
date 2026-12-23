import { current, freeze, original } from 'immer'
import { nameFirstMaster } from '@/font/firstMaster'
import { buildEmptyMasterLayer } from '@/font/masterLayerBuilders'
import {
  renameAxisKeys,
  renameLayerAxes,
  type RenamedAxes,
} from '@/font/renameAxes'
import {
  dropMasterKerningEntries,
  seedMasterKerningEntries,
  type MasterKerningSeed,
} from '@/lib/kerning/kerningPairSets'
/**
 * Project-level store actions: load, close, hydrate, and mark save state.
 */
import type { StateCreator } from 'zustand'
import type { FontData, FontSource, GlyphData, GlyphLayerData } from '@/domain'
import type { GlobalState } from '@/store/types'
import {
  clearProjectArchive,
  getProjectArchiveFirstMasterId,
  ingestProjectData,
} from '@/lib/project/projectArchive'
import type {
  ProjectSourceFormat,
  ProjectRoundTripFormat,
} from '@/lib/project/projectFormats'
import type { KumikoProjectUiState } from '@/lib/project/projectTypes'
import { findSourceIdAtLocation } from '@/font/designspaceLocation'
import { activateShownLayer } from '@/store/shownLayer'
import type { GlyphEditTimes } from '@/lib/glyph/glyphEditTimes'
import { isLayerOfMaster, isMasterLayer } from '@/lib/glyph/masterLayers'
import { getProjectGlyphEditTimes } from '@/lib/glyph/glyphEditTimes'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import {
  clampEditorCursorIndex,
  syncEditorTextFromGlyphIds,
} from '@/store/editorLine'
import { syncFilteredGlyphList } from '@/store/glyphSearch'
import { readsGlyphGeometry } from '@/lib/glyph/overviewCustomFilters'
import { listGlyphGeometryToEvict } from '@/store/glyphGeometryEviction'
import { getGlyphMapIndex, setGlyphMapIndex } from '@/store/glyphMapIndex'
import { getGlyphLayer, getActiveLayerId } from '@/domain/glyphLayer'
import { markGlyphsDirty, markProjectDirty } from '@/store/dirtyState'

type ImmerSet = Parameters<
  StateCreator<GlobalState, [['zustand/immer', never]], []>
>[0]

const createEmptyPersistenceQueue = (): GlobalState['persistenceQueue'] => ({
  projectQueued: false,
  uiStateQueued: false,
  glyphIds: [],
  deletedGlyphIds: [],
  revision: 0,
  projectRevision: null,
  uiStateRevision: null,
  glyphRevisions: {},
  deletedGlyphRevisions: {},
  status: 'idle',
  lastError: null,
})

const hasQueuedPersistence = (state: GlobalState) =>
  state.persistenceQueue.projectQueued ||
  state.persistenceQueue.uiStateQueued ||
  state.persistenceQueue.glyphIds.length > 0 ||
  state.persistenceQueue.deletedGlyphIds.length > 0

const syncDirtyListsFromQueue = (state: GlobalState) => {
  state.dirtyGlyphIds = [...state.persistenceQueue.glyphIds]
  state.deletedGlyphIds = [...state.persistenceQueue.deletedGlyphIds]
  state.isDirty = hasQueuedPersistence(state)
}

// A lazy load reads the saved glyph, and unsaved edits here are ahead of it.
const withLoadedGeometry = (
  existing: GlyphData,
  loaded: GlyphData,
  isUnsaved: boolean
): GlyphData => {
  if (isGlyphGeometryLoaded(existing)) {
    return existing
  }
  const known = Object.entries(existing).filter(
    ([, value]) => isUnsaved || value !== undefined
  )
  return {
    ...loaded,
    ...Object.fromEntries(known),
    layers: loaded.layers,
    layerOrder: loaded.layerOrder,
    sourceData: loaded.sourceData,
    componentGlyphIds: loaded.componentGlyphIds,
    hasDrawableContent: loaded.hasDrawableContent,
  }
}

export const buildProjectActions = (
  set: ImmerSet,
  clearTemporal: () => void,
  withTemporalPaused: (callback: () => void) => void
) => ({
  loadProjectState: (
    id: string,
    title: string,
    fontData: FontData,
    projectMetadata: Record<string, unknown> | null = null,
    projectSourceFormat: ProjectSourceFormat | null = null,
    projectRoundTripFormat: ProjectRoundTripFormat | null = null,
    projectUiState: KumikoProjectUiState | null = null
  ) => {
    withTemporalPaused(() =>
      set((state) => {
        const hotFontData = ingestProjectData(
          fontData,
          projectMetadata,
          projectSourceFormat,
          projectRoundTripFormat
        )
        state.projectId = id
        state.projectLoadCount += 1
        state.projectTitle = title
        state.fontData = hotFontData
        state.isDirty = false
        state.persistenceStatus = 'idle'
        state.persistenceError = null
        state.hasSaveConflict = false
        state.persistenceQueue = createEmptyPersistenceQueue()
        state.dirtyGlyphIds = []
        state.deletedGlyphIds = []
        state.hasLocalChanges = false
        state.localDirtyGlyphIds = []
        state.localDeletedGlyphIds = []
        state.glyphEditTimes = getProjectGlyphEditTimes(projectMetadata)
        state.glyphGeometryAccess = {}
        state.glyphGeometryAccessCounter = 0
        state.editorGlyphIds = []
        state.editorText = ''
        state.editorTextCursorIndex = 0
        state.editorActiveGlyphIndex = 0
        state.workspaceView = 'overview'
        state.overviewGroupBy = 'script'
        state.overviewSectionId = projectUiState?.overviewSectionId ?? 'all'
        state.overviewGridState = projectUiState?.overviewGridState ?? null
        state.overviewTopGlyphId = projectUiState?.overviewTopGlyphId ?? null
        const firstGlyph = Object.values(hotFontData.glyphs)[0]
        const firstMasterId = getProjectArchiveFirstMasterId()
        const firstMasterLayerId =
          firstMasterId &&
          firstGlyph &&
          getGlyphLayer(firstGlyph, firstMasterId)
            ? firstMasterId
            : null
        state.selectedLayerId =
          projectUiState?.selectedLayerId ??
          (firstMasterLayerId ||
            (firstGlyph ? getActiveLayerId(firstGlyph) : null) ||
            null)
        const axes = hotFontData.axes?.axes ?? []
        const uiLocation = projectUiState?.editLocation
        // It may be from before a pull that renamed axes.
        const storedEditLocation =
          uiLocation &&
          Object.keys(uiLocation).every(
            (key) => axes.length === 0 || axes.some(({ name }) => name === key)
          )
            ? uiLocation
            : null
        // Multi-master: editLocation is the source of truth. A saved location may
        // be between masters, in which case activeMasterId stays null.
        state.activeMasterId = storedEditLocation
          ? findSourceIdAtLocation(
              hotFontData,
              storedEditLocation,
              projectUiState?.activeMasterId
            )
          : projectUiState?.activeMasterId &&
              hotFontData.sources?.[projectUiState.activeMasterId]
            ? projectUiState.activeMasterId
            : null
        state.activeMasterId =
          !storedEditLocation &&
          state.selectedLayerId &&
          hotFontData.sources?.[state.selectedLayerId]
            ? state.selectedLayerId
            : state.activeMasterId
        const activeSource = state.activeMasterId
          ? hotFontData.sources?.[state.activeMasterId]
          : null
        state.editLocation = storedEditLocation
          ? { ...storedEditLocation }
          : activeSource
            ? { ...activeSource.location }
            : {}
        syncFilteredGlyphList(state)

        for (const glyph of Object.values(hotFontData.glyphs)) {
          if (isGlyphGeometryLoaded(glyph)) {
            state.glyphGeometryAccessCounter += 1
            state.glyphGeometryAccess[glyph.id] =
              state.glyphGeometryAccessCounter
          }
        }

        const storedSelectedGlyphId = projectUiState?.selectedGlyphId ?? null
        if (
          storedSelectedGlyphId &&
          hotFontData.glyphs[storedSelectedGlyphId]
        ) {
          state.selectedGlyphId = storedSelectedGlyphId
        } else if (
          state.selectedGlyphId &&
          !hotFontData.glyphs[state.selectedGlyphId]
        ) {
          state.selectedGlyphId = Object.keys(hotFontData.glyphs)[0] ?? null
          state.selectedNodeIds = []
          state.selectedSegment = null
          state.selectedGuideline = null
        } else if (!state.selectedGlyphId) {
          state.selectedGlyphId = Object.keys(hotFontData.glyphs)[0] ?? null
        }
        if (state.selectedGlyphId) {
          state.editorGlyphIds = [state.selectedGlyphId]
          syncEditorTextFromGlyphIds(state)
          state.editorTextCursorIndex = 1
          state.editorActiveGlyphIndex = 0
          activateShownLayer(state, state.fontData)
        }
      })
    )
    // Undoing past this point would bring back a replaced version.
    clearTemporal()
  },

  // Puts unsaved glyphs back after a newer version of the project was loaded.
  restoreUnsavedGlyphs: (
    unsaved: Pick<
      GlobalState,
      'fontData' | 'glyphEditTimes' | 'persistenceQueue'
    >
  ) =>
    withTemporalPaused(() =>
      set((state) => {
        if (!state.fontData) {
          return
        }
        for (const glyphId of unsaved.persistenceQueue.glyphIds) {
          const glyph = unsaved.fontData?.glyphs[glyphId]
          if (!glyph) {
            continue
          }
          state.fontData.glyphs[glyphId] = glyph
          state.glyphEditTimes[glyphId] = unsaved.glyphEditTimes[glyphId]
          if (!state.localDirtyGlyphIds.includes(glyphId)) {
            state.localDirtyGlyphIds.push(glyphId)
          }
          state.glyphGeometryAccessCounter += 1
          state.glyphGeometryAccess[glyphId] = state.glyphGeometryAccessCounter
        }
        state.persistenceQueue = {
          ...unsaved.persistenceQueue,
          lastError: null,
        }
        syncDirtyListsFromQueue(state)
        state.persistenceStatus = state.isDirty ? 'queued' : 'saved'
        state.persistenceQueue.status = state.persistenceStatus
        state.hasLocalChanges ||= state.isDirty
      })
    ),

  hydratePersistedLocalChanges: (
    dirtyGlyphIds: string[],
    deletedGlyphIds: string[],
    glyphEditTimes: GlyphEditTimes = {}
  ) =>
    set((state) => {
      state.localDirtyGlyphIds = [...dirtyGlyphIds]
      state.localDeletedGlyphIds = [...deletedGlyphIds]
      state.glyphEditTimes = {
        ...state.glyphEditTimes,
        ...glyphEditTimes,
      }
      state.hasLocalChanges =
        dirtyGlyphIds.length > 0 || deletedGlyphIds.length > 0
    }),

  hydrateGlyphGeometry: (
    glyphs: FontData['glyphs'][string][],
    options?: {
      geometryOnly?: boolean
      keepGlyphIds?: string[]
      maxLoadedGlyphs?: number
    }
  ) =>
    withTemporalPaused(() => {
      set((state) => {
        const loadedMap = original(state)?.fontData?.glyphs
        if (!state.fontData || !loadedMap || glyphs.length === 0) {
          return
        }

        // Drafting the map costs more than a frame in a large font, so this
        // builds the next one directly.
        const nextMap = { ...loadedMap }
        const { count, loadedIds } = getGlyphMapIndex(loadedMap)
        const nextLoadedIds = new Set(loadedIds)
        const unsavedGlyphIds = new Set(state.dirtyGlyphIds)
        for (const glyph of glyphs) {
          const existing = nextMap[glyph.id]
          if (!existing) {
            continue
          }
          const merged = options?.geometryOnly
            ? withLoadedGeometry(existing, glyph, unsavedGlyphIds.has(glyph.id))
            : { ...existing, ...glyph }
          const activeLayerId =
            existing.activeLayerId && merged.layers?.[existing.activeLayerId]
              ? existing.activeLayerId
              : glyph.activeLayerId
          nextMap[glyph.id] =
            merged === existing && activeLayerId === existing.activeLayerId
              ? existing
              : freeze({ ...merged, activeLayerId }, true)
          if (isGlyphGeometryLoaded(merged)) {
            nextLoadedIds.add(glyph.id)
          } else {
            nextLoadedIds.delete(glyph.id)
          }
          state.glyphGeometryAccessCounter += 1
          state.glyphGeometryAccess[glyph.id] = state.glyphGeometryAccessCounter
        }

        const evictedGlyphIds = listGlyphGeometryToEvict({
          loadedIds: nextLoadedIds,
          accessByGlyphId: current(state.glyphGeometryAccess),
          dirtyGlyphIds: state.dirtyGlyphIds,
          localDirtyGlyphIds: state.localDirtyGlyphIds,
          deletedGlyphIds: state.deletedGlyphIds,
          localDeletedGlyphIds: state.localDeletedGlyphIds,
          editorGlyphIds: state.editorGlyphIds,
          selectedGlyphId: state.selectedGlyphId,
          keepGlyphIds: [
            ...glyphs.map((glyph) => glyph.id),
            ...(options?.keepGlyphIds ?? []),
          ],
          maxLoadedGlyphs: options?.maxLoadedGlyphs,
        })
        for (const glyphId of evictedGlyphIds) {
          const evicted = { ...nextMap[glyphId]!, activeLayerId: null }
          delete evicted.layers
          nextMap[glyphId] = Object.freeze(evicted)
          nextLoadedIds.delete(glyphId)
          delete state.glyphGeometryAccess[glyphId]
        }

        const { axes, sources } = state.fontData
        activateShownLayer(state, { glyphs: nextMap, axes, sources })
        Object.freeze(nextMap[state.selectedGlyphId ?? ''])

        state.fontData.glyphs = Object.freeze(nextMap)
        setGlyphMapIndex(nextMap, { count, loadedIds: nextLoadedIds })

        // Lazily loaded outlines cannot change which glyphs a list holds.
        if (
          !options?.geometryOnly ||
          state.overviewCustomFilters.some(readsGlyphGeometry)
        ) {
          syncFilteredGlyphList(state)
        }
      })
    }),

  hydrateExternalGlyphDeletions: (glyphIds: string[]) =>
    withTemporalPaused(() => {
      set((state) => {
        if (!state.fontData || glyphIds.length === 0) {
          return
        }

        const deletedGlyphIds = new Set(
          glyphIds.filter((glyphId) => Boolean(state.fontData?.glyphs[glyphId]))
        )
        if (deletedGlyphIds.size === 0) {
          return
        }

        for (const glyphId of deletedGlyphIds) {
          delete state.fontData.glyphs[glyphId]
          delete state.glyphGeometryAccess[glyphId]
        }
        state.fontData.glyphOrder = (
          state.fontData.glyphOrder ?? Object.keys(state.fontData.glyphs)
        ).filter((glyphId) => !deletedGlyphIds.has(glyphId))
        state.editorGlyphIds = state.editorGlyphIds.filter(
          (glyphId) => !deletedGlyphIds.has(glyphId)
        )
        syncEditorTextFromGlyphIds(state)
        state.editorTextCursorIndex = clampEditorCursorIndex(
          state,
          state.editorTextCursorIndex
        )
        if (
          state.previewGlyphMetrics &&
          deletedGlyphIds.has(state.previewGlyphMetrics.glyphId)
        ) {
          state.previewGlyphMetrics = null
        }
        if (
          state.selectedGlyphId &&
          deletedGlyphIds.has(state.selectedGlyphId)
        ) {
          const fallbackGlyphId =
            state.editorGlyphIds[
              Math.max(0, state.editorTextCursorIndex - 1)
            ] ??
            state.editorGlyphIds[0] ??
            Object.keys(state.fontData.glyphs)[0] ??
            null
          state.selectedGlyphId = fallbackGlyphId
          state.editorActiveGlyphIndex = state.editorGlyphIds.indexOf(
            fallbackGlyphId ?? ''
          )
          if (state.editorActiveGlyphIndex < 0) {
            state.editorActiveGlyphIndex = 0
          }
          state.selectedNodeIds = []
          state.selectedSegment = null
          state.selectedGuideline = null
        }
        activateShownLayer(state, state.fontData)
        syncFilteredGlyphList(state)
      })
    }),

  closeProjectState: () =>
    set((state) => {
      state.fontData = null
      state.projectId = null
      state.projectTitle = ''
      state.isDirty = false
      state.persistenceStatus = 'idle'
      state.persistenceError = null
      state.persistenceQueue = createEmptyPersistenceQueue()
      state.dirtyGlyphIds = []
      state.deletedGlyphIds = []
      state.hasLocalChanges = false
      state.localDirtyGlyphIds = []
      state.localDeletedGlyphIds = []
      state.glyphEditTimes = {}
      state.glyphGeometryAccess = {}
      state.glyphGeometryAccessCounter = 0
      state.editorGlyphIds = []
      state.editorText = ''
      state.editorTextCursorIndex = 0
      state.editorActiveGlyphIndex = 0
      state.previewGlyphMetrics = null
      state.filteredGlyphList = []
      state.selectedNodeIds = []
      state.selectedSegment = null
      state.masterEdit = null
      state.selectedGuideline = null
      state.openedComment = null
      state.commentDrafts = {}
      state.selectedLayerId = null
      state.activeMasterId = null
      state.editLocation = {}
      state.workspaceView = 'overview'
      state.overviewGroupBy = 'script'
      state.overviewSectionId = 'all'
      state.overviewGridState = null
      state.overviewTopGlyphId = null
      clearProjectArchive()
      clearTemporal()
    }),

  // Pass the ids that were actually persisted so edits made during an async
  // save are not cleared; omit both to clear everything (full save/commit).
  markDraftSaved: (
    savedDirtyIds?: string[],
    savedDeletedIds?: string[],
    savedRevision?: number
  ) =>
    set((state) => {
      if (!savedDirtyIds && !savedDeletedIds) {
        state.isDirty = false
        state.dirtyGlyphIds = []
        state.deletedGlyphIds = []
        state.persistenceQueue = {
          ...createEmptyPersistenceQueue(),
          revision: state.persistenceQueue.revision,
        }
        return
      }
      const savedDirty = new Set(savedDirtyIds ?? [])
      const savedDeleted = new Set(savedDeletedIds ?? [])
      const canClearRevision = (revision: number | undefined) =>
        savedRevision === undefined || (revision ?? 0) <= savedRevision

      if (!hasQueuedPersistence(state) && savedRevision === undefined) {
        state.dirtyGlyphIds = state.dirtyGlyphIds.filter(
          (id) => !savedDirty.has(id)
        )
        state.deletedGlyphIds = state.deletedGlyphIds.filter(
          (id) => !savedDeleted.has(id)
        )
        state.isDirty =
          state.dirtyGlyphIds.length > 0 || state.deletedGlyphIds.length > 0
        return
      }

      state.persistenceQueue.glyphIds = state.persistenceQueue.glyphIds.filter(
        (id) => {
          if (
            savedDirty.has(id) &&
            canClearRevision(state.persistenceQueue.glyphRevisions[id])
          ) {
            delete state.persistenceQueue.glyphRevisions[id]
            return false
          }
          return true
        }
      )
      state.persistenceQueue.deletedGlyphIds =
        state.persistenceQueue.deletedGlyphIds.filter((id) => {
          if (
            savedDeleted.has(id) &&
            canClearRevision(state.persistenceQueue.deletedGlyphRevisions[id])
          ) {
            delete state.persistenceQueue.deletedGlyphRevisions[id]
            return false
          }
          return true
        })
      // A deletion still waiting has to be stored together with the project.
      if (
        state.persistenceQueue.projectQueued &&
        state.persistenceQueue.deletedGlyphIds.length === 0 &&
        canClearRevision(state.persistenceQueue.projectRevision ?? undefined)
      ) {
        state.persistenceQueue.projectQueued = false
        state.persistenceQueue.projectRevision = null
      }
      if (
        state.persistenceQueue.uiStateQueued &&
        canClearRevision(state.persistenceQueue.uiStateRevision ?? undefined)
      ) {
        state.persistenceQueue.uiStateQueued = false
        state.persistenceQueue.uiStateRevision = null
      }
      syncDirtyListsFromQueue(state)
      if (!state.isDirty && state.persistenceQueue.status === 'saving') {
        state.persistenceQueue.status = 'saved'
      }
    }),

  setSaveConflict: (message: string) =>
    set((state) => {
      state.hasSaveConflict = true
      state.persistenceStatus = 'error'
      state.persistenceError = message
      state.persistenceQueue.status = 'error'
      state.persistenceQueue.lastError = message
    }),

  setPersistenceStatus: (
    status: GlobalState['persistenceStatus'],
    error: string | null = null
  ) =>
    set((state) => {
      // Only loading the stored version settles a conflict.
      if (state.hasSaveConflict) {
        return
      }
      if (status === 'saved' && hasQueuedPersistence(state)) {
        state.persistenceStatus = 'queued'
        state.persistenceError = null
        state.persistenceQueue.status = 'queued'
        state.persistenceQueue.lastError = null
        return
      }
      state.persistenceStatus = status
      state.persistenceError = error
      state.persistenceQueue.status = status
      state.persistenceQueue.lastError = error
    }),

  updateFontInfo: (update: {
    fontInfo: FontData['fontInfo']
    unitsPerEm?: number
  }) =>
    set((state) => {
      if (!state.fontData || !update.fontInfo) {
        return
      }

      state.fontData.fontInfo = update.fontInfo
      if (update.unitsPerEm !== undefined) {
        state.fontData.unitsPerEm = update.unitsPerEm
      }
      markProjectDirty(state)
    }),

  updateFontSettings: (
    fontDataUpdate: Partial<FontData>,
    renamedAxes: RenamedAxes = {}
  ) =>
    set((state) => {
      if (!state.fontData) {
        return
      }

      const prevSources = state.fontData.sources ?? {}
      state.fontData = {
        ...state.fontData,
        ...fontDataUpdate,
        glyphs: state.fontData.glyphs,
      }

      if (Object.keys(renamedAxes).length > 0) {
        state.editLocation = renameAxisKeys(state.editLocation, renamedAxes)
        const renamedGlyphIds: string[] = []
        for (const glyph of Object.values(state.fontData.glyphs)) {
          const isNamingAxes = Object.values(glyph.layers ?? {}).some(
            (layer) => layer.braceLocation || layer.bracketAxisRules
          )
          if (!isNamingAxes) continue
          glyph.layers = renameLayerAxes(glyph.layers!, renamedAxes)
          renamedGlyphIds.push(glyph.id)
        }
        markGlyphsDirty(state, renamedGlyphIds)
      }

      // Keep per-glyph master layers consistent with source CRUD: drop layers for
      // removed sources, and follow source renames into the layer display name.
      if (fontDataUpdate.sources) {
        const nextSources = fontDataUpdate.sources
        const removed = Object.keys(prevSources).filter(
          (id) => !nextSources[id]
        )
        const renamed = Object.keys(nextSources).filter(
          (id) =>
            prevSources[id] && prevSources[id].name !== nextSources[id].name
        )
        for (const id of removed) {
          dropMasterKerningEntries(state.fontData, id)
        }
        // Same invariant as applyImportedMaster: a new non-default master
        // gets its own (empty) pair sets instead of inheriting the canonical.
        if (Object.keys(prevSources).length > 0) {
          for (const id of Object.keys(nextSources)) {
            if (!prevSources[id]) {
              seedMasterKerningEntries(state.fontData, id)
            }
          }
        }
        if (removed.length > 0 || renamed.length > 0) {
          const removedSet = new Set(removed)
          const [heir] = Object.values(nextSources)
          const changedGlyphIds: string[] = []
          for (const glyph of Object.values(state.fontData.glyphs)) {
            if (!glyph.layers) {
              continue
            }
            const removedLayers = Object.entries(glyph.layers).filter(
              ([, layer]) => removed.some((id) => isLayerOfMaster(layer, id))
            )
            for (const [id, layer] of removedLayers) {
              // Imports file these under the default master, wherever they are.
              if (layer.type === 'brace' && heir) {
                layer.associatedMasterId = heir.id
              } else {
                delete glyph.layers[id]
              }
            }
            if (removedLayers.length > 0) {
              changedGlyphIds.push(glyph.id)
              // Without one, sync takes any other layer for the master's.
              if (heir && !Object.values(glyph.layers).some(isMasterLayer)) {
                const [, base] =
                  removedLayers.find(([, layer]) => isMasterLayer(layer)) ??
                  removedLayers[0]
                glyph.layers[heir.id] = buildEmptyMasterLayer(heir, base)
                glyph.layerOrder = [heir.id, ...(glyph.layerOrder ?? [])]
              }
            }
            for (const id of renamed) {
              if (glyph.layers[id]) {
                glyph.layers[id].name = nextSources[id].name
              }
            }
            if (glyph.layerOrder) {
              const { layers } = glyph
              glyph.layerOrder = glyph.layerOrder.filter((id) => layers[id])
            }
            if (glyph.activeLayerId && !glyph.layers[glyph.activeLayerId]) {
              glyph.activeLayerId =
                glyph.layerOrder?.[0] ?? Object.keys(glyph.layers)[0] ?? null
            }
          }
          markGlyphsDirty(state, changedGlyphIds)
          if (state.activeMasterId && removedSet.has(state.activeMasterId)) {
            state.activeMasterId = Object.keys(nextSources)[0] ?? null
            state.selectedLayerId = state.activeMasterId
            state.editLocation = state.activeMasterId
              ? { ...nextSources[state.activeMasterId].location }
              : {}
          }
          const selected =
            state.selectedGlyphId &&
            state.fontData.glyphs[state.selectedGlyphId]
          if (
            selected &&
            selected.layers &&
            state.selectedLayerId &&
            !selected.layers[state.selectedLayerId]
          ) {
            state.selectedLayerId = state.activeMasterId
          }
        }
      }

      // The master may have been moved.
      const master = state.fontData.sources?.[state.activeMasterId ?? '']
      if (master) {
        state.editLocation = { ...master.location }
      }
      activateShownLayer(state, state.fontData)

      markProjectDirty(state)
    }),

  applyImportedMaster: (input: {
    source: FontSource
    layersByGlyphId: Record<string, GlyphLayerData>
    newGlyphs?: GlyphData[]
    kerning?: MasterKerningSeed
  }) =>
    set((state) => {
      if (!state.fontData) {
        return
      }
      Object.assign(
        state.fontData,
        nameFirstMaster(
          state.fontData,
          Object.values(original(state.fontData)!.glyphs)
        )
      )
      const prevSources = state.fontData.sources ?? {}
      // Only a genuinely new master gets a seeded entry: re-applying an
      // existing source (the default master included) must not change which
      // pair set it kerns with.
      const isNewNonDefaultMaster = !prevSources[input.source.id]
      state.fontData.sources = {
        ...prevSources,
        [input.source.id]: input.source,
      }
      // Non-default masters must carry their own kerning entry: without one,
      // getMasterKerningPairs falls back to the canonical (default) pairs.
      if (isNewNonDefaultMaster) {
        seedMasterKerningEntries(state.fontData, input.source.id, input.kerning)
      }
      for (const [glyphId, layer] of Object.entries(input.layersByGlyphId)) {
        const glyph = state.fontData.glyphs[glyphId]
        // Only touch glyphs already in memory; evicted ones load the freshly
        // written record (with this layer) when next accessed.
        if (!glyph || !isGlyphGeometryLoaded(glyph)) {
          continue
        }
        glyph.layers = glyph.layers ?? {}
        glyph.layers[input.source.id] = layer
        if (!glyph.layerOrder?.includes(input.source.id)) {
          glyph.layerOrder = [
            ...(glyph.layerOrder ?? Object.keys(glyph.layers)),
            input.source.id,
          ]
        }
      }
      for (const glyph of input.newGlyphs ?? []) {
        if (state.fontData.glyphs[glyph.id]) {
          continue
        }
        state.fontData.glyphs[glyph.id] = glyph
        if (!state.fontData.glyphOrder?.includes(glyph.id)) {
          state.fontData.glyphOrder = [
            ...(state.fontData.glyphOrder ?? []),
            glyph.id,
          ]
        }
      }
      activateShownLayer(state, state.fontData)
      markProjectDirty(state)
      syncFilteredGlyphList(state)
    }),
})
