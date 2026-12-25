import { useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import { temporal, type TemporalState } from 'zundo'
import type { GlobalState } from '@/store/types'
import {
  DEFAULT_OVERVIEW_SEARCH_OPTIONS,
  IDS_DICTIONARY,
} from '@/store/glyphSearch'
import {
  loadAppOverviewCustomFilters,
  loadCommentName,
  loadShowGuidelines,
} from '@/lib/preferences/appPreferences'
import { buildUiActions } from '@/store/actions/uiActions'
import { buildGlyphActions } from '@/store/actions/glyphActions'
import { buildPathActions } from '@/store/actions/pathActions'
import { buildShapeActions } from '@/store/actions/shapeActions'
import { buildStrokeActions } from '@/store/actions/strokeActions'
import { buildStrokeLineActions } from '@/store/actions/strokeLineActions'
import { buildPartWeightActions } from '@/store/actions/partWeightActions'
import { buildProjectActions } from '@/store/actions/projectActions'
import { buildWholeActions } from '@/store/actions/wholeActions'
import { buildDraftActions } from '@/store/actions/draftActions'
import { buildBehaviorActions } from '@/store/actions/behaviorActions'
import { buildCommentActions } from '@/store/actions/commentActions'
import { buildGuidelineActions } from '@/store/actions/guidelineActions'
import { buildKerningActions } from '@/store/actions/kerningActions'
import {
  areTemporalTrackedStatesEqual,
  createHistoryActions,
  forgetMasterListHistory,
  createHistoryEntry,
  partializeTemporalState,
  type TemporalTrackedState,
} from '@/store/history'

export type {
  CommentAuthor,
  CommentPlace,
  GlobalState,
  OpenComment,
  OpenTypeFeaturesState,
  OverviewCustomFilter,
  OverviewSearchOptionsState,
  OverviewGroupByState,
  PersistenceQueueState,
  PersistenceStatus,
  SelectedNodeRef,
  SelectedSegmentState,
  ViewportState,
  EditorPage,
  WorkspaceView,
} from '@/store/types'

const initialState = {
  fontData: null,
  projectId: null,
  projectLoadCount: 0,
  projectTitle: '',
  isDirty: false,
  persistenceStatus: 'idle' as const,
  persistenceError: null,
  hasSaveConflict: false,
  persistenceQueue: {
    projectQueued: false,
    uiStateQueued: false,
    glyphIds: [],
    deletedGlyphIds: [],
    revision: 0,
    projectRevision: null,
    uiStateRevision: null,
    glyphRevisions: {},
    deletedGlyphRevisions: {},
    status: 'idle' as const,
    lastError: null,
  },
  dirtyGlyphIds: [],
  deletedGlyphIds: [],
  hasLocalChanges: false,
  localDirtyGlyphIds: [],
  localDeletedGlyphIds: [],
  glyphEditTimes: {},
  projectEditTimes: {},
  glyphGeometryAccess: {},
  glyphGeometryAccessCounter: 0,
  editorGlyphIds: [],
  editorText: '',
  editorTextCursorIndex: 0,
  editorActiveGlyphIndex: 0,
  editorReferenceGlyphIds: [],
  previewGlyphMetrics: null,
  componentGhostPaths: null,
  partReplacementPreview: null,
  outlinePreview: null,
  componentTargetRect: null,
  idsDictionary: IDS_DICTIONARY,
  currentSearchQuery: '',
  overviewCustomFilters: loadAppOverviewCustomFilters(),
  overviewSearchOptions: DEFAULT_OVERVIEW_SEARCH_OPTIONS,
  filteredGlyphList: [],
  selectedGlyphId: null,
  selectedLayerId: 'default',
  activeMasterId: null,
  editLocation: {},
  isDesignspaceScrubbing: false,
  selectedNodeIds: [],
  selectedSegment: null,
  masterEdit: null,
  referenceFontName: null,
  referenceFontVisible: false,
  referenceFontChar: null,
  referenceFontColor: '#1f6feb',
  referenceFontOpacity: 0.2,
  referenceFontResidualEnabled: false,
  referenceFontResidualStatus: 'idle' as const,
  referenceFontResidualData: null,
  referenceFontResidualError: null,
  referenceFontResidualSummary: null,
  visibleBackdropLayerIds: [],
  hideActiveLayer: false,
  showGuidelines: loadShowGuidelines(),
  selectedGuideline: null,
  guidelineRequest: null,
  openedComment: null,
  commentDrafts: {},
  showDoneComments: false,
  commentName: loadCommentName(),
  workspaceView: 'overview' as const,
  editorPageRequest: null,
  featureWorkspaceRequest: null,
  featureWorkspaceSnapshot: null,
  overviewGroupBy: 'script' as const,
  overviewSectionId: 'all',
  overviewGridState: null,
  overviewTopGlyphId: null,
  viewport: {
    zoom: 0.46,
    pan: { x: 0, y: 30 },
  },
} satisfies Partial<GlobalState>

export const useStore = create<GlobalState>()(
  temporal(
    immer((set) => ({
      ...initialState,

      // ── UI / editor actions ──────────────────────────────────────────────
      ...buildUiActions(set),

      // ── Glyph-level actions ──────────────────────────────────────────────
      ...buildGlyphActions(set),
      ...buildDraftActions(set),
      ...buildWholeActions(set),
      ...buildBehaviorActions(set),
      ...buildKerningActions(set),
      ...buildGuidelineActions(set),
      ...buildCommentActions(set),

      setActiveMasterId: (id: string | null) => {
        const isSwitch = id !== useStore.getState().activeMasterId
        buildGlyphActions(set).setActiveMasterId(id)
        if (isSwitch) {
          forgetMasterListHistory(useStore.temporal)
        }
      },

      setEditLocation: (location: Record<string, number>) => {
        buildGlyphActions(set).setEditLocation(location)
        forgetMasterListHistory(useStore.temporal)
      },

      // ── Path / node actions ──────────────────────────────────────────────
      ...buildPathActions(set),
      ...buildStrokeActions(set),
      ...buildStrokeLineActions(set),
      ...buildPartWeightActions(set),
      ...buildShapeActions(set),

      // ── Project lifecycle actions ────────────────────────────────────────
      ...buildProjectActions(
        set,
        () => useStore.temporal.getState().clear(),
        (callback) => {
          const temporal = useStore.temporal.getState()
          const wasTracking = temporal.isTracking
          if (wasTracking) {
            temporal.pause()
          }
          try {
            callback()
          } finally {
            if (wasTracking) {
              temporal.resume()
            }
          }
        }
      ),
    })),
    {
      partialize: partializeTemporalState,
      // Treat any transition that involves a null fontData (project open/close)
      // as "unchanged" so it is never recorded. Otherwise the null→loaded open
      // transition becomes the bottom of the undo stack, and undoing far enough
      // restores fontData = null, which routes the app back to the Home screen.
      equality: areTemporalTrackedStatesEqual,
      limit: 50,
      handleSet: (handleSet) => (pastState, replace, currentState) => {
        const entry = createHistoryEntry(
          pastState as TemporalTrackedState,
          currentState as TemporalTrackedState
        )
        if (entry) {
          handleSet(entry as typeof pastState, replace)
        }
      },
    }
  )
)

const withoutHistory = {
  getState: useStore.getState,
  setState: (update: (state: GlobalState) => void) => {
    useStore.temporal.getState().pause()
    try {
      useStore.setState(update)
    } finally {
      useStore.temporal.getState().resume()
    }
  },
}
useStore.temporal.setState(
  createHistoryActions(withoutHistory, useStore.temporal)
)

export const useTemporalStore = <T>(
  selector: (state: TemporalState<unknown>) => T
): T =>
  useSyncExternalStore(
    useStore.temporal.subscribe,
    () => selector(useStore.temporal.getState()),
    () => selector(useStore.temporal.getState())
  )
