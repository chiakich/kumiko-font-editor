import type { NewGlyph } from '@/store/emptyGlyph'
import type { MasterKerningSeed } from '@/lib/kerning/kerningPairSets'
import type {
  ProjectRoundTripFormat,
  ProjectSourceFormat,
} from '@/lib/project/projectFormats'
import type { KumikoProjectUiState } from '@/lib/project/projectTypes'
import type { PersistenceStatus } from '@/lib/project/persistenceStatus'
import type { PathBooleanOperation } from '@/lib/pathBooleanOperations'
import type { LineEdit } from '@/lib/strokes/lineEdits'
import type { Stroke } from '@/lib/strokes/stroke'
import type { OutlineOffsetOptions } from '@/lib/outlineOffset'
import type {
  CurveCommand,
  CurveCounts,
  CurveSelection,
} from '@/lib/curves/editGlyphCurves'
import type { CurvePlace } from '@/lib/curves/insertPoint'
import type { MasterRepair } from '@/lib/masters/repairMasters'
import type { StrokeWeight } from '@/lib/strokes/strokeDefaults'
import type { GlyphEditTimes } from '@/lib/glyph/glyphEditTimes'
import type { RadarReferenceData } from '@/lib/qualityCheck/qualityRadar'
import type {
  OverviewCustomFilter,
  OverviewSearchField,
} from '@/lib/glyph/glyphOverview'
import type {
  AnchorBehaviorDraft,
  GlyphSelector,
  OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures'
export type { ProjectRoundTripFormat, ProjectSourceFormat }
export type { OpenTypeFeaturesState }
export type { OverviewCustomFilter }
export type { PersistenceStatus }
import type { CellBearings } from '@/sceneView/cellBearings'
import type { RenamedAxes } from '@/font/renameAxes'
import type {
  GlyphGuideline,
  FontData,
  FontInfo,
  FontSource,
  GlyphData,
  GlyphLayerData,
  GlyphMetrics,
  KumikoColor,
  OnCurveNodeType,
  PathData,
  PathNode,
} from '@/domain/types'
import type {
  GuidelinePlace,
  GuidelineRef,
  GuidelineScope,
} from '@/domain/guidelines'

// What an edit will make of the metrics.
export interface PreviewMetrics extends GlyphMetrics {
  // Only in a column.
  vertical?: CellBearings
}

export interface SelectedNodeRef {
  pathId: string
  nodeId: string
}

export interface SelectedSegmentState {
  pathId: string
  startNodeId: string
  endNodeId: string
  type: 'line' | 'quad' | 'cubic' | 'quadBlob'
}

export interface ViewportState {
  zoom: number
  pan: { x: number; y: number }
}

export type WorkspaceView = 'overview' | 'editor' | 'features'
// A page of the editor that another screen can ask for.
export type EditorPage = 'features' | 'kerning'
export type OverviewGroupByState = 'none' | 'script' | 'block'
export interface OverviewSearchOptionsState {
  fields: OverviewSearchField[]
  matchCase: boolean
  regex: boolean
}

export interface PersistenceQueueState {
  projectQueued: boolean
  uiStateQueued: boolean
  glyphIds: string[]
  deletedGlyphIds: string[]
  revision: number
  projectRevision: number | null
  uiStateRevision: number | null
  glyphRevisions: Record<string, number>
  deletedGlyphRevisions: Record<string, number>
  status: PersistenceStatus
  lastError: string | null
}

export type ReferenceFontResidualStatus =
  | 'idle'
  | 'computing'
  | 'ready'
  | 'error'

export interface ReferenceFontResidualSummary {
  source: string
  sampleCount: number
  entryCount: number
}

export interface GlyphDraft {
  glyph: NewGlyph
  paths: PathData[]
  width: number
}

// Outlines for a master that has none of the glyph yet.
export interface WholeLayer {
  masterId: string
  width: number
  paths: PathData[]
}

export interface MasterFill extends WholeLayer {
  // What the master holds now, or nothing is added to it.
  beside: PathData[]
}

export interface GlyphPathReplacement {
  glyphId: string
  layerId: string
  expectedPaths: PathData[]
  removedPathIds: string[]
  paths: PathData[]
}

export interface OutlinePreview {
  glyphId: string
  layerId: string
  paths: PathData[]
  // Shows what it was before as well. The canvas is only to look at then.
  isBeforeShown?: boolean
}

export interface OutlineEdit {
  glyphId: string
  // By layer; an outline changed since then is left alone.
  layers: Record<string, { from: PathData[]; to: PathData[] }>
}

// The last edit that other masters followed.
export interface MasterEdit {
  glyphId: string
  openLayerId: string
  // All that followed while the note about it is up.
  layers: Array<{ id: string; before: PathData[]; after: PathData[] }>
  // Those the latest edit did not reach.
  missedIds: string[]
  // Those that followed got parts that were made for them.
  hasOwnParts?: boolean
  // After a change that was not told, while the note was up.
  isCarried?: boolean
}

export interface CurveEditResult extends CurveCounts {
  glyphs: number
}

export type FeatureWorkspaceView =
  | { kind: 'home' }
  | { kind: 'index' }
  | { kind: 'feature'; featureId: string }
  // A feature that is only in FEA text Kumiko keeps as it is.
  | { kind: 'raw'; tag: string }
  | { kind: 'kern'; orientation?: 'horizontal' | 'vertical' }
  | { kind: 'classes' }

// Guides of different glyphs may have the same id.
export type SelectedGuideline = GuidelineRef & { glyphId: string }

export interface CommentPlace {
  x: number
  y: number
  masterId: string
}

export interface CommentAuthor {
  author: string
  login?: string
}

// Either an existing comment or the place of a new one.
export interface OpenComment {
  glyphId: string
  commentId?: string
  place?: CommentPlace
  // A list opens one that can be out of view.
  from: 'canvas' | 'list'
}

export interface GuidelineRequest {
  glyphId: string
  scope: GuidelineScope
  angle: number
  body: { xMin: number; yMin: number; xMax: number; yMax: number }
  guides: GuidelinePlace[]
}

export type GuidelineChanges = Partial<
  Pick<GlyphGuideline, 'x' | 'y' | 'angle' | 'name' | 'locked'>
>

export interface PartReplacementPreview {
  added: PathData[]
  removed: PathData[]
  // Offered, and not picked by the user.
  isSuggested?: boolean
  isWhole?: boolean
}

export interface GlobalState {
  fontData: FontData | null
  projectId: string | null
  // Tells two loads of one project apart, such as before and after a pull.
  projectLoadCount: number
  projectTitle: string
  isDirty: boolean
  persistenceStatus: PersistenceStatus
  persistenceError: string | null
  hasSaveConflict: boolean
  persistenceQueue: PersistenceQueueState
  dirtyGlyphIds: string[]
  deletedGlyphIds: string[]
  hasLocalChanges: boolean
  localDirtyGlyphIds: string[]
  localDeletedGlyphIds: string[]
  glyphEditTimes: GlyphEditTimes
  // Last change here to anything but a glyph, by project.
  projectEditTimes: Record<string, number>
  glyphGeometryAccess: Record<string, number>
  glyphGeometryAccessCounter: number
  editorGlyphIds: string[]
  editorText: string
  editorTextCursorIndex: number
  editorActiveGlyphIndex: number
  // Glyphs currently needed by editor-side reference previews. Their geometry
  // should survive undo snapshots so previews do not immediately reload it.
  editorReferenceGlyphIds: string[]
  previewGlyphMetrics: {
    glyphId: string
    metrics: PreviewMetrics
  } | null
  // Ghost outline previewed in the editor before inserting a component copy.
  componentGhostPaths: PathData[] | null
  // Outlines a part replacement would add and remove, shown before it applies.
  partReplacementPreview: PartReplacementPreview | null
  // Outlines shown on the canvas in place of those of the layer.
  outlinePreview: OutlinePreview | null
  // Destination region of the searched component, in glyph font units.
  componentTargetRect: {
    xMin: number
    yMin: number
    xMax: number
    yMax: number
  } | null
  idsDictionary: Record<string, string[]>
  currentSearchQuery: string
  filteredGlyphList: GlyphData[]
  selectedGlyphId: string | null
  selectedLayerId: string | null
  // Font-wide active master (a FontSource.id); null means none selected.
  activeMasterId: string | null
  // Current position in design space. master switch snaps it to source.location;
  // variable font (Phase 1) generalises it to any continuous location.
  editLocation: Record<string, number>
  // Transient UI state while a variable-axis slider is actively being scrubbed.
  isDesignspaceScrubbing: boolean
  // Reference font for tracing (loaded font held in lib/referenceFont; here we
  // keep only serialisable UI state). referenceFontChar overrides the character
  // shown; when null the editing glyph's own character is used.
  referenceFontName: string | null
  referenceFontVisible: boolean
  referenceFontChar: string | null
  referenceFontColor: string
  referenceFontOpacity: number
  referenceFontResidualEnabled: boolean
  referenceFontResidualStatus: ReferenceFontResidualStatus
  referenceFontResidualData: RadarReferenceData | null
  referenceFontResidualError: string | null
  referenceFontResidualSummary: ReferenceFontResidualSummary | null
  // Non-active glyph layers shown as a faint backdrop behind the editing layer.
  // This can include master layers when a backup layer is selected.
  visibleBackdropLayerIds: string[]
  // Hide the active editing layer's outline, e.g. to trace from a backdrop.
  hideActiveLayer: boolean
  showGuidelines: boolean
  selectedGuideline: SelectedGuideline | null
  // Only the canvas knows what is visible, so it places new guides.
  guidelineRequest: GuidelineRequest | null
  openedComment: OpenComment | null
  // What was typed and not sent, by what it is for.
  commentDrafts: Record<string, string>
  showDoneComments: boolean
  // How someone who is not signed in to GitHub signs.
  commentName: string
  selectedNodeIds: string[]
  selectedSegment: SelectedSegmentState | null
  masterEdit: MasterEdit | null
  workspaceView: WorkspaceView
  // One-shot request from other screens (e.g. the feature workspace) to open
  // a place in the window at the right of the editor, which clears it.
  editorPageRequest: EditorPage | null
  // Last feature-workspace UI state so leaving and returning does not reset
  // the preview text, direction, or open view. Session-only.
  featureWorkspaceSnapshot: {
    view: FeatureWorkspaceView
    text: string
    direction: 'ltr' | 'ttb'
    languageOptionId: string | null
  } | null
  // One-shot deep link into the feature workspace, consumed by its screen.
  featureWorkspaceRequest:
    | { kind: 'home' }
    | { kind: 'kern' }
    | { kind: 'classes' }
    | { kind: 'feature'; tag: string }
    | null
  overviewCustomFilters: OverviewCustomFilter[]
  overviewSearchOptions: OverviewSearchOptionsState
  overviewGroupBy: OverviewGroupByState
  overviewSectionId: string
  overviewGridState: unknown | null
  overviewTopGlyphId: string | null
  viewport: ViewportState

  setSearchQuery: (query: string) => void
  setOverviewSearchOptions: (
    options: Partial<OverviewSearchOptionsState>
  ) => void
  addOverviewCustomFilter: (
    filter: Omit<OverviewCustomFilter, 'id'> & { id?: string }
  ) => string
  updateOverviewCustomFilter: (filter: OverviewCustomFilter) => void
  deleteOverviewCustomFilter: (filterId: string) => void
  refreshFilteredGlyphList: () => void
  setSelectedGlyphId: (id: string | null) => void
  addGlyphToEditor: (id: string) => void
  insertGlyphIntoEditor: (id: string, afterGlyphId?: string | null) => void
  removeGlyphFromEditor: (id: string) => void
  setEditorTextCursorIndex: (index: number) => void
  setEditorActiveGlyphIndex: (index: number) => void
  setEditorTextState: (
    text: string,
    glyphIds: string[],
    cursorIndex: number,
    activeGlyphIndex?: number
  ) => void
  setWorkspaceView: (view: WorkspaceView) => void
  requestEditorPage: (page: EditorPage | null) => void
  requestFeatureWorkspace: (
    request: GlobalState['featureWorkspaceRequest']
  ) => void
  setFeatureWorkspaceSnapshot: (
    snapshot: GlobalState['featureWorkspaceSnapshot']
  ) => void
  setOverviewGrouping: (groupBy: OverviewGroupByState) => void
  setOverviewSectionId: (sectionId: string) => void
  setOverviewGridState: (state: unknown | null) => void
  setOverviewTopGlyphId: (glyphId: string | null) => void
  deleteGlyphs: (glyphIds: string[]) => void
  renameGlyph: (oldGlyphId: string, newGlyphId: string) => boolean
  setGlyphColor: (glyphId: string, color: KumikoColor | null) => void
  setLayerColor: (
    glyphId: string,
    layerId: string,
    color: KumikoColor | null
  ) => void
  pasteGlyphCopies: (
    glyphs: GlyphData[],
    options?: { afterGlyphId?: string | null }
  ) => string[]
  addComponentRef: (glyphId: string, componentGlyphId: string) => boolean
  addGlyphs: (glyphs: Array<NewGlyph & { width?: number }>) => string[]
  // In the active master. Skips what is drawn already, except earlier drafts
  // that nobody changed.
  saveGlyphDrafts: (drafts: GlyphDraft[]) => string[]
  markGlyphsReviewed: (glyphIds: string[]) => void
  insertGlyph: (glyph: GlyphData) => void
  upsertKerningPair: (
    left: GlyphSelector,
    right: GlyphSelector,
    value: number,
    orientation?: 'horizontal' | 'vertical'
  ) => void
  deleteKerningPair: (
    left: GlyphSelector,
    right: GlyphSelector,
    orientation?: 'horizontal' | 'vertical'
  ) => void
  upsertKerningGroup: (draft: {
    id?: string
    side: 'left' | 'right'
    name: string
    glyphs: string[]
  }) => void
  deleteKerningGroup: (groupId: string) => void
  upsertAnchorBehavior: (draft: AnchorBehaviorDraft) => void
  deleteAnchorBehavior: (glyphId: string, anchorId: string) => void
  setSelectedNodeIds: (ids: string[]) => void
  setSelectedSegment: (segment: SelectedSegmentState | null) => void
  setEditorReferenceGlyphIds: (ids: string[]) => void
  setSelectedLayerId: (id: string | null) => void
  setActiveMasterId: (id: string | null) => void
  setEditLocation: (location: Record<string, number>) => void
  setDesignspaceScrubbing: (isScrubbing: boolean) => void
  createBackupLayer: (glyphId: string) => void
  createGlyphMasterLayer: (glyphId: string, masterId: string) => void
  duplicateLayer: (glyphId: string, layerId: string) => void
  deleteBackupLayer: (glyphId: string, layerId: string) => void
  renameBackupLayer: (glyphId: string, layerId: string, name: string) => void
  promoteBackupToMaster: (glyphId: string, layerId: string) => void
  setReferenceFontName: (name: string | null) => void
  setReferenceFontVisible: (visible: boolean) => void
  setReferenceFontChar: (char: string | null) => void
  setReferenceFontColor: (color: string) => void
  setReferenceFontOpacity: (opacity: number) => void
  setReferenceFontResidualComputing: () => void
  setReferenceFontResidualReady: (
    data: RadarReferenceData,
    summary: ReferenceFontResidualSummary
  ) => void
  setReferenceFontResidualError: (message: string) => void
  clearReferenceFontResidual: () => void
  toggleBackdropLayer: (layerId: string) => void
  toggleActiveLayerHidden: () => void
  openComment: (comment: OpenComment | null) => void
  setCommentDraft: (key: string, text: string | null) => void
  setShowDoneComments: (isShown: boolean) => void
  setCommentName: (name: string) => void
  addComment: (
    glyphId: string,
    place: CommentPlace,
    text: string,
    author: CommentAuthor
  ) => void
  addCommentReply: (
    glyphId: string,
    commentId: string,
    text: string,
    author: CommentAuthor
  ) => void
  editCommentText: (
    glyphId: string,
    commentId: string,
    id: string,
    text: string
  ) => void
  setCommentDone: (
    glyphId: string,
    commentId: string,
    done: boolean,
    by: CommentAuthor | null,
    reply?: string
  ) => void
  deleteCommentReply: (glyphId: string, commentId: string, id: string) => void
  deleteComment: (glyphId: string, commentId: string) => void
  setShowGuidelines: (isShown: boolean) => void
  selectGuideline: (guide: SelectedGuideline | null) => void
  requestGuideline: (request: GuidelineRequest | null) => void
  addGuideline: (
    glyphId: string,
    scope: GuidelineScope,
    place: GuidelinePlace
  ) => void
  updateGuideline: (
    glyphId: string,
    guide: GuidelineRef,
    changes: GuidelineChanges
  ) => void
  deleteGuideline: (glyphId: string, guide: GuidelineRef) => void
  // False when there is none here, or when it is locked.
  deleteSelectedGuideline: (glyphId: string) => boolean
  nudgeSelectedGuideline: (glyphId: string, dx: number, dy: number) => boolean
  // Moves a guide from the glyph to its master or back.
  toggleGuidelineScope: (glyphId: string, guide: GuidelineRef) => void
  updateViewport: (zoom: number, panX: number, panY: number) => void
  updateNodePosition: (
    glyphId: string,
    pathId: string,
    nodeId: string,
    newPos: { x: number; y: number }
  ) => void
  updateNodePositions: (
    glyphId: string,
    updates: Array<{
      pathId: string
      nodeId: string
      newPos: { x: number; y: number }
    }>
  ) => void
  applyBatchNodePositions: (
    batch: Array<{
      glyphId: string
      updates: Array<{
        pathId: string
        nodeId: string
        newPos: { x: number; y: number }
      }>
    }>
  ) => void
  updateNodeType: (
    glyphId: string,
    pathId: string,
    nodeId: string,
    type: OnCurveNodeType
  ) => void
  updateGlyphMetrics: (glyphId: string, metrics: Partial<GlyphMetrics>) => void
  updateGlyphVerticalMetrics: (
    glyphId: string,
    metrics: { height?: number; origin?: number }
  ) => void
  createPath: (glyphId: string, path: PathData) => void
  // Tells the id of the new path, which is selected as well.
  addStroke: (glyphId: string, stroke: Stroke) => string | null
  // Adds the contours of one stroke of the brush and selects them.
  addInk: (
    glyphId: string,
    outline: (options: {
      kind: 'cubic' | 'quadratic'
      isClockwise: boolean
      unitsPerEm?: number
    }) => PathNode[][]
  ) => void
  updateStrokes: (
    glyphId: string,
    updates: Array<{ pathId: string; stroke: Stroke }>
  ) => void
  // For the points of a centre line, which other masters change as well.
  editStrokeLine: (glyphId: string, pathId: string, edit: LineEdit) => void
  copyStrokes: (
    glyphId: string,
    layerId: string,
    pathIds: string[],
    ratios: Record<string, { x: number; y: number }>
  ) => { changed: string[]; blocked: string[] }
  releaseStrokes: (glyphId: string, pathIds: string[]) => void
  setPartWeight: (glyphId: string, layerId: string, changed: PathData[]) => void
  duplicatePaths: (
    glyphId: string,
    pathIds: string[],
    by: { x: number; y: number }
  ) => number
  turnPaths: (glyphId: string, pathIds: string[], degrees: number) => boolean
  // Skips glyphs whose outlines are no longer the expected ones.
  replacePathsInGlyphs: (replacements: GlyphPathReplacement[]) => string[]
  replacePaths: (
    glyphId: string,
    removedPathIds: string[],
    paths: PathData[],
    // Told before anyone hears of the change.
    remember?: (pathIds: string[]) => void
  ) => string[]
  // Fills an empty layer that is open.
  putWhole: (
    glyphId: string,
    layerId: string,
    open: { width: number; parts: PathData[][] },
    others?: WholeLayer[],
    remember?: (pathIds: string[][]) => void
  ) => void
  // Adds to the open layer, and to other masters that go along.
  putPart: (
    glyphId: string,
    paths: PathData[],
    others?: MasterFill[],
    // Told before anyone hears of the change.
    remember?: (pathIds: string[]) => void
  ) => string[]
  appendNodesToPath: (
    glyphId: string,
    pathId: string,
    nodes: PathNode[],
    prepend?: boolean
  ) => void
  // The id of the new point.
  insertPoint: (
    glyphId: string,
    pathId: string,
    place: CurvePlace,
    pull?: { x: number; y: number }
  ) => string | null
  // Returns the keys of the points at the cuts.
  cutPaths: (
    glyphId: string,
    cut: (
      path: PathData
    ) => { pieces: PathData[]; selectedNodeIds: string[] } | null
  ) => string[]
  closePath: (glyphId: string, pathId: string) => void
  connectOpenPaths: (
    glyphId: string,
    sourcePathId: string,
    sourceNodeId: string,
    targetPathId: string,
    targetNodeId: string
  ) => { pathId: string; nodeIds: string[] } | null
  reconnectSelectedNodes: (
    glyphId: string,
    selectedNodeIds: string[]
  ) => string[]
  applyPathBooleanOperation: (
    glyphId: string,
    pathIds: string[],
    operation: PathBooleanOperation
  ) => string[]
  applyOutlineOffset: (
    glyphId: string,
    distance: number,
    options?: OutlineOffsetOptions
  ) => void
  applyBatchOutlineOffset: (
    glyphIds: string[],
    distance: number,
    options?: OutlineOffsetOptions
  ) => void
  convertLineSegmentToCurve: (
    glyphId: string,
    pathId: string,
    startNodeId: string,
    endNodeId: string
  ) => string[]
  reversePaths: (glyphId: string, pathIds: string[]) => void
  setStartPoint: (glyphId: string, pathId: string, nodeId: string) => void
  fixOutlineFault: (glyphId: string, faultId: string) => boolean
  deleteSelectedNodes: (
    glyphId: string,
    selectedNodeIds: string[],
    isOnlyHere?: boolean
  ) => void
  deleteSelectedNodesKeepingShape: (
    glyphId: string,
    selectedNodeIds: string[]
  ) => void
  revertOtherMasters: () => void
  forgetMasterEdit: () => void
  // The weights are by layer, for strokes that are copied to it.
  repairMasters: (
    glyphId: string,
    weights?: Record<string, StrokeWeight>
  ) => MasterRepair | null
  editCurves: (
    glyphIds: string[],
    command: CurveCommand,
    selection?: CurveSelection
  ) => CurveEditResult
  // The points to select are given for the open glyph only.
  applyOutlineEdits: (
    edits: OutlineEdit[],
    selectedNodeIds?: string[]
  ) => string[]
  loadProjectState: (
    id: string,
    title: string,
    fontData: FontData,
    projectMetadata?: Record<string, unknown> | null,
    projectSourceFormat?: ProjectSourceFormat | null,
    projectRoundTripFormat?: ProjectRoundTripFormat | null,
    projectUiState?: KumikoProjectUiState | null
  ) => void
  hydrateGlyphGeometry: (
    glyphs: GlyphData[],
    options?: {
      geometryOnly?: boolean
      keepGlyphIds?: string[]
      maxLoadedGlyphs?: number
    }
  ) => void
  hydrateExternalGlyphDeletions: (glyphIds: string[]) => void
  hydratePersistedLocalChanges: (
    dirtyGlyphIds: string[],
    deletedGlyphIds: string[],
    glyphEditTimes?: GlyphEditTimes
  ) => void
  closeProjectState: () => void
  markDraftSaved: (
    savedDirtyIds?: string[],
    savedDeletedIds?: string[],
    savedRevision?: number
  ) => void
  // Stops autosave until the user saves on purpose or reloads.
  setSaveConflict: (message: string) => void
  restoreUnsavedGlyphs: (
    unsaved: Pick<
      GlobalState,
      'fontData' | 'glyphEditTimes' | 'persistenceQueue'
    >
  ) => void
  setPersistenceStatus: (
    status: PersistenceStatus,
    error?: string | null
  ) => void
  updateFontInfo: (update: { fontInfo: FontInfo; unitsPerEm?: number }) => void
  updateFontSettings: (
    fontDataUpdate: Partial<FontData>,
    renamedAxes?: RenamedAxes
  ) => void
  // Reflect an imported binary master in the store: register the source and, for
  // glyphs whose geometry is currently loaded, attach the pre-built master layer.
  // Records were already persisted; evicted glyphs re-hydrate them on access.
  applyImportedMaster: (input: {
    source: FontSource
    layersByGlyphId: Record<string, GlyphLayerData>
    newGlyphs?: GlyphData[]
    // Pairs to seed the new master's kerning entry with (a copy-method master
    // copies its base master's pairs); defaults to an empty set.
    kerning?: MasterKerningSeed
  }) => void
  setPreviewGlyphMetrics: (glyphId: string, metrics: PreviewMetrics) => void
  setComponentGhostPaths: (paths: PathData[] | null) => void
  setOutlinePreview: (preview: OutlinePreview | null) => void
  setPartReplacementPreview: (
    preview: GlobalState['partReplacementPreview']
  ) => void
  setComponentTargetRect: (
    rect: { xMin: number; yMin: number; xMax: number; yMax: number } | null
  ) => void
  clearPreviewGlyphMetrics: (glyphId?: string) => void
}
