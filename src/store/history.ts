import type { StoreApi } from 'zustand'
import type { TemporalState } from 'zundo'
import type { FontData, GlyphData, KerningPair } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import {
  describeAxes,
  findRenamedAxes,
  renameAxisKeys,
} from '@/font/renameAxes'
import { findMasterOfSameUfo } from '@/font/layerSources'
import {
  findSourceIdAtLocation,
  getShownLayer,
  isInterpolatedEditLocation,
} from '@/font/designspaceLocation'
import {
  markGlyphsAdded,
  markGlyphsDeleted,
  markGlyphsDirty,
  markProjectDirty,
  markUiStateDirty,
} from '@/store/dirtyState'
import {
  activateShownLayer,
  masterIdOf,
  showLayer,
  showMaster,
} from '@/store/shownLayer'
import type { GlobalState } from '@/store/types'

interface Change<T> {
  before: T
  after: T
}

interface HistoryStep {
  glyphs: Map<string, Change<GlyphData | undefined>>
  project: Map<string, Change<unknown>>
}

interface HistoryPlace {
  view: GlobalState['workspaceView']
  glyphId: string | null
}

export interface TemporalTrackedState {
  fontData: FontData | null
  step?: HistoryStep
  // Where the step was made.
  place?: HistoryPlace
}

export const readHistoryPlace = ({
  workspaceView: view,
  editorGlyphIds,
  editorActiveGlyphIndex,
  selectedGlyphId,
}: GlobalState): HistoryPlace => ({
  view,
  glyphId:
    (view === 'editor' ? editorGlyphIds[editorActiveGlyphIndex] : null) ??
    selectedGlyphId,
})

export const partializeTemporalState = (
  state: GlobalState
): TemporalTrackedState => ({
  fontData: state.fontData,
  place: readHistoryPlace(state),
})

// Opening or closing a project is not something to undo.
export const areTemporalTrackedStatesEqual = (
  pastState: TemporalTrackedState,
  currentState: TemporalTrackedState
) =>
  !pastState.fontData ||
  !currentState.fontData ||
  pastState.fontData === currentState.fontData

const listChanges = <T extends object>(before: T, after: T) => {
  const changes = new Map<string, Change<T[keyof T]>>()
  const compare = (key: keyof T & string) => {
    if (before[key] !== after[key]) {
      changes.set(key, { before: before[key], after: after[key] })
    }
  }
  const keys = Object.keys(before) as Array<keyof T & string>
  keys.forEach(compare)
  // Merging the two key sets of a large font takes most of a frame.
  const nextKeys = Object.keys(after) as Array<keyof T & string>
  if (nextKeys.some((key, index) => key !== keys[index])) {
    nextKeys.filter((key) => !(key in before)).forEach(compare)
  }
  return changes
}

const isOnlyActiveLayerChange = ({
  before,
  after,
}: Change<GlyphData | undefined>) =>
  Boolean(before && after) &&
  [...listChanges(before!, after!).keys()].every(
    (key) => key === 'activeLayerId'
  )

// Holds the changed glyphs themselves: by the time a step is undone or redone,
// memory and the database may no longer have their outlines.
export const createHistoryEntry = (
  pastState: TemporalTrackedState,
  currentState: TemporalTrackedState
): TemporalTrackedState | null => {
  if (!pastState.fontData || !currentState.fontData) {
    return null
  }
  const project: HistoryStep['project'] = listChanges(
    pastState.fontData,
    currentState.fontData
  )
  project.delete('glyphs')
  const glyphs: HistoryStep['glyphs'] = listChanges(
    pastState.fontData.glyphs,
    currentState.fontData.glyphs
  )
  for (const [glyphId, change] of glyphs) {
    if (isOnlyActiveLayerChange(change)) {
      glyphs.delete(glyphId)
    }
  }
  return glyphs.size > 0 || project.size > 0
    ? { fontData: null, step: { glyphs, project }, place: currentState.place }
    : null
}

const restoreGlyph = (
  current: GlyphData | undefined,
  restored: GlyphData
): GlyphData => {
  if (!current) {
    return restored
  }
  // A glyph that was not loaded when the step ran kept its outlines.
  if (isGlyphGeometryLoaded(current) && !isGlyphGeometryLoaded(restored)) {
    return {
      ...restored,
      layers: current.layers,
      layerOrder: current.layerOrder,
      activeLayerId: current.activeLayerId,
      sourceData: current.sourceData,
    }
  }
  const { activeLayerId } = current
  return activeLayerId && restored.layers?.[activeLayerId]
    ? { ...restored, activeLayerId }
    : restored
}

const listChangedLayers = (glyph: GlyphData, change: Change<unknown>) => {
  const { before, after } = change as Change<GlyphData | undefined>
  return Object.values(glyph.layers ?? {}).filter(
    ({ id }) =>
      before?.layers?.[id] &&
      after?.layers?.[id] &&
      before.layers[id] !== after.layers[id]
  )
}

const listMastersWithNewGuides = (
  project: HistoryStep['project']
): string[] => {
  const { before, after } = (project.get('sources') ?? {}) as Partial<
    Change<FontData['sources']>
  >
  return Object.keys(after ?? {}).filter(
    (id) => before?.[id] && before[id].guidelines !== after![id]!.guidelines
  )
}

// The view may have moved to another master or backup since the step.
const revealChange = (state: GlobalState, { glyphs, project }: HistoryStep) => {
  const fontData = state.fontData!
  const { activeMasterId, editLocation, selectedGlyphId } = state
  const isInstance = isInterpolatedEditLocation(fontData, editLocation)
  const layersOf = (glyphId: string) => {
    const glyph = fontData.glyphs[glyphId]
    const change = glyphs.get(glyphId)
    return glyph && change ? listChangedLayers(glyph, change) : []
  }

  const ownLayers = layersOf(selectedGlyphId ?? '')
  if (ownLayers.length > 0) {
    const shown = isInstance
      ? null
      : getShownLayer(
          fontData.glyphs[selectedGlyphId!],
          state.selectedLayerId,
          findSourceIdAtLocation(fontData, editLocation, activeMasterId)
        )
    if (!ownLayers.some(({ id }) => id === shown?.id)) {
      showLayer(state, ownLayers[0]!)
      markUiStateDirty(state)
    }
    return
  }

  const masterIds = new Set(
    [...glyphs.keys()].flatMap((id) => layersOf(id).map(masterIdOf))
  )
  for (const [key, ownKey] of [
    ['kerningPairs', 'kerningPairsByMaster'],
    ['verticalKerningPairs', 'verticalKerningPairsByMaster'],
  ] as const) {
    const { before, after } = project.get(ownKey) ?? {}
    listChanges(before ?? {}, after ?? {}).forEach((_, id) => masterIds.add(id))
    if (project.has(key)) {
      Object.keys(fontData.sources ?? {})
        .filter((id) => !fontData[ownKey]?.[id])
        .forEach((id) => masterIds.add(id))
    }
  }
  const guideMasterIds = listMastersWithNewGuides(project)
  guideMasterIds.forEach((id) => masterIds.add(id))
  // A master that is only a layer of a UFO shows the guides of the UFO.
  const activeSource = fontData.sources?.[activeMasterId ?? '']
  const shownOwner =
    activeSource && findMasterOfSameUfo(fontData.sources, activeSource)
  if (shownOwner && guideMasterIds.includes(shownOwner.id)) {
    masterIds.add(activeMasterId!)
  }
  const masterId = [...masterIds].find((id) => fontData.sources?.[id ?? ''])
  if (masterId && (isInstance || !masterIds.has(activeMasterId ?? ''))) {
    showMaster(state, masterId)
    markUiStateDirty(state)
  }
}

// The renamed glyph has its other id now, also where it is open.
const followRename = (state: GlobalState, from: string[], to: string[]) => {
  if (from.length !== 1 || to.length !== 1) return
  const rename = (id: string) => (id === from[0] ? to[0]! : id)
  if (state.editorGlyphIds.includes(from[0]!)) {
    state.editorGlyphIds = state.editorGlyphIds.map(rename)
  }
  if (state.selectedGlyphId) {
    state.selectedGlyphId = rename(state.selectedGlyphId)
  }
}

const applyStep = (
  state: GlobalState,
  current: FontData,
  { glyphs: glyphChanges, project }: HistoryStep,
  side: keyof Change<unknown>
) => {
  const glyphs = { ...current.glyphs }
  const added: string[] = []
  const changed: string[] = []
  const deleted: string[] = []
  for (const [glyphId, change] of glyphChanges) {
    const restored = change[side]
    if (!restored) {
      delete glyphs[glyphId]
      deleted.push(glyphId)
      continue
    }
    ;(glyphs[glyphId] ? changed : added).push(glyphId)
    glyphs[glyphId] = restoreGlyph(glyphs[glyphId], restored)
  }
  state.fontData = {
    ...current,
    ...Object.fromEntries(
      [...project].map(([key, change]) => [key, change[side]])
    ),
    glyphs,
  }

  followRename(state, deleted, added)
  markGlyphsDeleted(state, deleted)
  markGlyphsAdded(state, added)
  markGlyphsDirty(state, changed)
  if (project.size > 0) {
    markProjectDirty(state)
  }
  // The master may be elsewhere now, or its axes may have other names.
  if (project.has('axes') || project.has('sources')) {
    const master = state.fontData.sources?.[state.activeMasterId ?? '']
    state.editLocation = master
      ? { ...master.location }
      : renameAxisKeys(
          state.editLocation,
          findRenamedAxes(
            describeAxes(current.axes),
            describeAxes(state.fontData.axes)
          )
        )
    const masterIds = Object.keys(state.fontData.sources ?? {})
    if (state.activeMasterId && !master && masterIds.length > 0) {
      showMaster(state, masterIds[0]!)
    }
  }
  // Other changes of the masters touch the layers of all of them.
  if (
    (!project.has('sources') || listMastersWithNewGuides(project).length > 0) &&
    !project.has('axes')
  ) {
    revealChange(state, { glyphs: glyphChanges, project })
  }
  activateShownLayer(state, state.fontData)
}

type History = Pick<
  TemporalState<TemporalTrackedState>,
  'pastStates' | 'futureStates'
>

interface HistoryStore {
  getState: () => GlobalState
  setState: (update: (state: GlobalState) => void) => void
}

// Replaces zundo's undo and redo, which swap in a whole earlier state and leave
// nothing marked for saving.
export const createHistoryActions = (
  store: HistoryStore,
  history: Pick<StoreApi<History>, 'getState' | 'setState'>
) => {
  const move =
    (from: keyof History, to: keyof History, side: keyof Change<unknown>) =>
    (steps = 1) => {
      for (let count = 0; count < steps; count += 1) {
        const entry = history.getState()[from].at(-1)
        const current = store.getState().fontData
        if (!entry?.step || !current) {
          return
        }
        const { step } = entry
        store.setState((state) => applyStep(state, current, step, side))
        history.setState({
          [from]: history.getState()[from].slice(0, -1),
          // Taking it back again is asked for here.
          [to]: [
            ...history.getState()[to],
            { ...entry, place: readHistoryPlace(store.getState()) },
          ],
        })
      }
    }
  return {
    undo: move('pastStates', 'futureStates', 'before'),
    redo: move('futureStates', 'pastStates', 'after'),
  }
}

type HistoryApi = Pick<StoreApi<History>, 'getState' | 'setState'>

const nameProjectChange = (project: HistoryStep['project']) => {
  if (project.has('openTypeFeatures')) return 'features'
  if ([...project.keys()].some((key) => /kerning/i.test(key))) return 'kerning'
  return listMastersWithNewGuides(project).length > 0
    ? 'guidelines'
    : 'settings'
}

const findKind = (changes: Array<Change<unknown>>) => {
  const [first] = changes
  const isLikeFirst = ({ before, after }: Change<unknown>) =>
    !before === !first!.before && !after === !first!.after
  // Renaming adds a glyph and takes one away.
  if (!first || !changes.every(isLikeFirst)) return 'changed'
  return first.before ? (first.after ? 'changed' : 'deleted') : 'added'
}

const KERNING_KEYS = ['kerningPairs', 'verticalKerningPairs'] as const

const listChangedPairs = (project: HistoryStep['project']): KerningPair[] => {
  // A group with a new name is also written into its pairs.
  if (project.has('kerningGroups')) return []
  const listsOf = (key: (typeof KERNING_KEYS)[number]) => {
    const own = project.get(key) as
      | Change<KerningPair[] | undefined>
      | undefined
    const { before, after } = (project.get(`${key}ByMaster`) ?? {}) as Partial<
      Change<Record<string, KerningPair[]>>
    >
    const masterIds = Object.keys({ ...before, ...after })
    return [
      { before: own?.before, after: own?.after },
      ...masterIds.map((id) => ({ before: before?.[id], after: after?.[id] })),
    ]
  }
  const keyOf = ({ left, right }: KerningPair) => JSON.stringify([left, right])
  const changed = new Map<string, KerningPair>()
  for (const { before = [], after = [] } of KERNING_KEYS.flatMap(listsOf)) {
    const [old, next] = [new Set(before), new Set(after)]
    for (const pair of [
      ...after.filter((one) => !old.has(one)),
      ...before.filter((one) => !next.has(one)),
    ]) {
      changed.set(keyOf(pair), pair)
    }
  }
  return [...changed.values()]
}

// What the next undo or redo would change.
export const readNextStep = (
  history: Pick<HistoryApi, 'getState'>,
  direction: 'undo' | 'redo'
) => {
  const { pastStates, futureStates } = history.getState()
  const entry = (direction === 'undo' ? pastStates : futureStates).at(-1)
  if (!entry?.step) return null
  const { glyphs, project } = entry.step
  const [from, to] =
    direction === 'undo'
      ? (['after', 'before'] as const)
      : (['before', 'after'] as const)
  const removed = [...glyphs].filter(([, change]) => !change[to])
  const added = [...glyphs].filter(([, change]) => !change[from])
  // Taking a name back is no removal.
  const isRename = removed.length === 1 && added.length === 1
  return {
    entry,
    removedIds: isRename ? [] : removed.map(([id]) => id),
    pairs: glyphs.size === 0 ? listChangedPairs(project) : [],
    place: entry.place,
    glyphs: [...glyphs].map(([id, { before, after }]) => ({
      id,
      glyph: (before ?? after)!,
    })),
    kind: findKind([...glyphs.values()]),
    project: glyphs.size === 0 ? nameProjectChange(project) : null,
  }
}

export type NextStep = NonNullable<ReturnType<typeof readNextStep>>

export const showStepLayer = (
  state: GlobalState,
  { step }: Partial<TemporalTrackedState>
) => {
  if (step && state.fontData) revealChange(state, step)
}

// The steps before a forgotten one can only be reached through it.
const forgetSteps = (
  history: HistoryApi,
  shouldForget: (step: HistoryStep) => boolean
) => {
  const keepReachable = (entries: History['pastStates']) =>
    entries.slice(
      entries.findLastIndex(({ step }) => step && shouldForget(step)) + 1
    )
  const { pastStates, futureStates } = history.getState()
  const kept = {
    pastStates: keepReachable(pastStates),
    futureStates: keepReachable(futureStates),
  }
  if (
    kept.pastStates.length < pastStates.length ||
    kept.futureStates.length < futureStates.length
  ) {
    history.setState(kept)
  }
}

// Undoing these steps would bring back glyphs that were since replaced.
export const forgetGlyphHistory = (
  history: HistoryApi,
  glyphIds: readonly string[]
) =>
  forgetSteps(history, ({ glyphs }) =>
    glyphIds.some((glyphId) => glyphs.has(glyphId))
  )

// Undoing these steps would only bring back the layers of glyphs in memory.
export const forgetMasterListHistory = (history: HistoryApi) =>
  forgetSteps(history, ({ project }) => {
    const { before, after } = project.get('sources') ?? {}
    const idsOf = (sources: unknown) => Object.keys(sources ?? {}).sort()
    return idsOf(before).join('\0') !== idsOf(after).join('\0')
  })
