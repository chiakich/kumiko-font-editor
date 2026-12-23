import type { StoreApi } from 'zustand'
import type { TemporalState } from 'zundo'
import type { FontData, GlyphData } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import {
  describeAxes,
  findRenamedAxes,
  renameAxisKeys,
} from '@/font/renameAxes'
import {
  findSourceIdAtLocation,
  getShownLayer,
} from '@/font/designspaceLocation'
import {
  markGlyphsAdded,
  markGlyphsDeleted,
  markGlyphsDirty,
  markProjectDirty,
  markUiStateDirty,
} from '@/store/dirtyState'
import { activateShownLayer, showLayer } from '@/store/shownLayer'
import type { GlobalState } from '@/store/types'

interface Change<T> {
  before: T
  after: T
}

interface HistoryStep {
  glyphs: Map<string, Change<GlyphData | undefined>>
  project: Map<string, Change<unknown>>
}

export interface TemporalTrackedState {
  fontData: FontData | null
  step?: HistoryStep
}

export const partializeTemporalState = (
  state: GlobalState
): TemporalTrackedState => ({ fontData: state.fontData })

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
    ? { fontData: null, step: { glyphs, project } }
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

// The view may have moved to another master or backup since the step.
const revealChangedLayer = (state: GlobalState, { glyphs }: HistoryStep) => {
  const { fontData, selectedGlyphId } = state
  const change = glyphs.get(selectedGlyphId ?? '')
  const glyph = fontData?.glyphs[selectedGlyphId ?? '']
  if (!glyph || !change?.before || !change.after) {
    return
  }
  const { before, after } = change
  const changedIds = Object.keys(glyph.layers ?? {}).filter(
    (id) =>
      before.layers?.[id] &&
      after.layers?.[id] &&
      before.layers[id] !== after.layers[id]
  )
  const shown = getShownLayer(
    glyph,
    state.selectedLayerId,
    findSourceIdAtLocation(fontData, state.editLocation, state.activeMasterId)
  )
  if (changedIds.length > 0 && !changedIds.includes(shown?.id ?? '')) {
    showLayer(state, glyph.layers![changedIds[0]!]!)
    markUiStateDirty(state)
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
  }
  revealChangedLayer(state, { glyphs: glyphChanges, project })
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
          [to]: [...history.getState()[to], entry],
        })
      }
    }
  return {
    undo: move('pastStates', 'futureStates', 'before'),
    redo: move('futureStates', 'pastStates', 'after'),
  }
}

// Undoing these steps would bring back glyphs that were since replaced, and the
// steps before them can only be reached through them.
export const forgetGlyphHistory = (
  history: Pick<StoreApi<History>, 'getState' | 'setState'>,
  glyphIds: readonly string[]
) => {
  const keepReachable = (entries: History['pastStates']) =>
    entries.slice(
      entries.findLastIndex(({ step }) =>
        glyphIds.some((glyphId) => step?.glyphs?.has(glyphId))
      ) + 1
    )
  const { pastStates, futureStates } = history.getState()
  history.setState({
    pastStates: keepReachable(pastStates),
    futureStates: keepReachable(futureStates),
  })
}
