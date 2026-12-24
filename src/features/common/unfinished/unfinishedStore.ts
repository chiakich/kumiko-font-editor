import { create } from 'zustand'
import type { PlacedPart } from '@/features/common/unfinished/placedParts'
import type { Beginnings, Lack } from '@/lib/components/unfinishedLayers'
import {
  loadKumikoUiValue,
  saveKumikoUiValue,
} from '@/lib/project/kumikoProjectPersistence'

export interface BegunGlyph {
  begun?: Beginnings
  lacks?: Lack[]
  placed?: Record<string, Record<string, PlacedPart>>
  // Someone said that it is meant to be like this.
  isFinished?: true
}

export type BegunGlyphs = Record<string, BegunGlyph>

// Kept in this browser only, next to the project but not part of the font.
const UI_KEY = 'begunGlyphs'
const NONE: BegunGlyphs = {}

export const useUnfinishedStore = create<{
  projectId: string | null
  glyphs: BegunGlyphs
}>(() => ({ projectId: null, glyphs: NONE }))

let saving = Promise.resolve()

export const loadBegunGlyphs = (projectId: string) =>
  saving.then(() => loadKumikoUiValue<BegunGlyphs>(projectId, UI_KEY))

const merge = (before: BegunGlyphs, changes: BegunGlyphs) =>
  Object.fromEntries(
    Object.entries({ ...before, ...changes }).filter(
      ([, glyph]) => glyph.begun || glyph.isFinished
    )
  )

export const showBegunGlyphs = (projectId: string, changes: BegunGlyphs) =>
  useUnfinishedStore.setState((state) =>
    state.projectId === projectId && Object.keys(changes).length > 0
      ? { glyphs: merge(state.glyphs, changes) }
      : state
  )

export const keepBegunGlyphs = (projectId: string, changes: BegunGlyphs) => {
  if (Object.keys(changes).length === 0) return
  showBegunGlyphs(projectId, changes)
  // Another tab may have saved its own since they were loaded.
  saving = saving
    .then(async () => {
      const stored = await loadKumikoUiValue<BegunGlyphs>(projectId, UI_KEY)
      await saveKumikoUiValue(projectId, UI_KEY, merge(stored ?? NONE, changes))
    })
    .catch(console.warn)
}

export const setFinished = (glyphIds: string[], isFinished: boolean) => {
  const { projectId, glyphs } = useUnfinishedStore.getState()
  if (!projectId) return
  keepBegunGlyphs(
    projectId,
    Object.fromEntries(
      glyphIds.map((id) => {
        const glyph = { ...glyphs[id] }
        if (isFinished) glyph.isFinished = true
        else delete glyph.isFinished
        return [id, glyph]
      })
    )
  )
}

export type Unfinished = ReadonlyMap<string, Lack[]>

let listed: { glyphs: BegunGlyphs; unfinished: Unfinished } | null = null

const listUnfinished = (glyphs: BegunGlyphs) => {
  if (listed?.glyphs !== glyphs) {
    const unfinished = new Map(
      Object.entries(glyphs).flatMap(([id, { lacks, isFinished }]) =>
        lacks && lacks.length > 0 && !isFinished ? [[id, lacks]] : []
      )
    )
    listed = { glyphs, unfinished }
  }
  return listed.unfinished
}

export const getUnfinished = () =>
  listUnfinished(useUnfinishedStore.getState().glyphs)

// What was begun here and lacks something, by glyph.
export const useUnfinished = () =>
  useUnfinishedStore((state) => listUnfinished(state.glyphs))
