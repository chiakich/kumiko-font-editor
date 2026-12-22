import type { StoreApi } from 'zustand'
import type { TemporalState } from 'zundo'
import type { FontData, GlyphData } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import {
  markGlyphAdded,
  markGlyphDeleted,
  markGlyphDirty,
  markProjectDirty,
} from '@/store/dirtyState'
import {
  createTemporalFontDataSnapshot,
  getTemporalFontDataSource,
  getTemporalGeometryGlyphIds,
  rememberTemporalFontDataSource,
  type TemporalTrackedState,
} from '@/store/temporalSnapshot'
import type { GlobalState } from '@/store/types'

interface HistoryChange {
  glyphIds: string[]
  projectKeys: Array<keyof FontData>
}

const changes = new WeakMap<FontData, HistoryChange>()

const changedKeysOf = <T extends object>(before: T, after: T) => {
  const keys = (Object.keys(after) as Array<keyof T>).filter(
    (key) => before[key] !== after[key]
  )
  for (const key of Object.keys(before) as Array<keyof T>) {
    if (!(key in after)) {
      keys.push(key)
    }
  }
  return keys
}

const getHistoryChange = (
  before: FontData,
  after: FontData
): HistoryChange => ({
  glyphIds: changedKeysOf(before.glyphs, after.glyphs) as string[],
  projectKeys: changedKeysOf(before, after).filter((key) => key !== 'glyphs'),
})

const createHistoryEntry = (
  fontData: FontData,
  geometryGlyphIds: Iterable<string>,
  change: HistoryChange
): TemporalTrackedState => {
  const snapshot = createTemporalFontDataSnapshot(
    fontData,
    new Set([...geometryGlyphIds, ...change.glyphIds])
  )
  rememberTemporalFontDataSource(snapshot, fontData)
  changes.set(snapshot, change)
  return { fontData: snapshot }
}

// The snapshot leaves out outlines outside the working set, but undo needs
// those of every glyph the step changed.
export const recordHistoryChange = (
  pastState: TemporalTrackedState,
  currentState: TemporalTrackedState
): TemporalTrackedState => {
  if (!pastState.fontData || !currentState.fontData) {
    return pastState
  }
  const source = getTemporalFontDataSource(pastState.fontData)
  const change = getHistoryChange(
    source,
    getTemporalFontDataSource(currentState.fontData)
  )
  const { glyphs } = pastState.fontData
  if (change.glyphIds.every((id) => glyphs[id] === source.glyphs[id])) {
    changes.set(pastState.fontData, change)
    return pastState
  }
  const loadedGlyphIds = Object.values(glyphs)
    .filter(isGlyphGeometryLoaded)
    .map((glyph) => glyph.id)
  return createHistoryEntry(source, loadedGlyphIds, change)
}

// A glyph that was not loaded when the step ran kept its outlines.
const restoreGlyph = (current: GlyphData | undefined, restored: GlyphData) =>
  current && isGlyphGeometryLoaded(current) && !isGlyphGeometryLoaded(restored)
    ? {
        ...restored,
        layers: current.layers,
        layerOrder: current.layerOrder,
        activeLayerId: current.activeLayerId,
        sourceData: current.sourceData,
      }
    : restored

const restoreFontData = (
  current: FontData,
  restored: FontData,
  { glyphIds, projectKeys }: HistoryChange
): FontData => {
  const glyphs = { ...current.glyphs }
  for (const glyphId of glyphIds) {
    const glyph = restored.glyphs[glyphId]
    if (glyph) {
      glyphs[glyphId] = restoreGlyph(glyphs[glyphId], glyph)
    } else {
      delete glyphs[glyphId]
    }
  }
  return {
    ...current,
    ...Object.fromEntries(projectKeys.map((key) => [key, restored[key]])),
    glyphs,
  }
}

const markRestored = (
  state: GlobalState,
  before: FontData,
  after: FontData,
  { glyphIds, projectKeys }: HistoryChange
) => {
  for (const glyphId of glyphIds) {
    if (!after.glyphs[glyphId]) {
      markGlyphDeleted(state, glyphId)
    } else if (!before.glyphs[glyphId]) {
      markGlyphAdded(state, glyphId)
    } else {
      markGlyphDirty(state, glyphId)
    }
  }
  if (projectKeys.length > 0) {
    markProjectDirty(state)
  }
}

type History = Pick<
  TemporalState<TemporalTrackedState>,
  'pastStates' | 'futureStates'
>

interface HistoryStore {
  getState: () => GlobalState
  setState: (update: (state: GlobalState) => void) => void
}

// Replaces zundo's undo and redo: those swap in the whole snapshot, which drops
// outlines, reverts unrelated glyphs, and leaves nothing marked for saving.
export const createHistoryStep =
  (
    store: HistoryStore,
    history: Pick<StoreApi<History>, 'getState' | 'setState'>,
    from: keyof History,
    to: keyof History
  ) =>
  (steps = 1) => {
    for (let step = 0; step < steps; step += 1) {
      const entry = history.getState()[from].at(-1)
      const state = store.getState()
      const current = state.fontData
      const change = entry?.fontData && changes.get(entry.fontData)
      if (!entry?.fontData || !current || !change) {
        return
      }

      const next = restoreFontData(current, entry.fontData, change)
      const opposite = createHistoryEntry(
        current,
        getTemporalGeometryGlyphIds(state),
        change
      )
      store.setState((draft) => {
        draft.fontData = next
        markRestored(draft, current, next, change)
      })
      history.setState({
        [from]: history.getState()[from].slice(0, -1),
        [to]: [...history.getState()[to], opposite],
      })
    }
  }
