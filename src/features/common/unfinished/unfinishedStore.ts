import { create } from 'zustand'
import type { PlacedPart } from '@/features/common/unfinished/placedParts'
import type {
  Beginnings,
  Copies,
  Copy,
  Lack,
} from '@/lib/components/unfinishedLayers'
import {
  loadKumikoUiValue,
  saveKumikoUiValue,
} from '@/lib/project/kumikoProjectPersistence'

export interface BegunGlyph {
  begun?: Beginnings
  lacks?: Lack[]
  copies?: Copies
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
      ([, glyph]) => glyph.begun || glyph.copies || glyph.isFinished
    )
  )

// Another tab may have saved its own since they were loaded.
const save = (
  projectId: string,
  toChanges: (stored: BegunGlyphs) => BegunGlyphs
) => {
  saving = saving
    .then(async () => {
      const stored =
        (await loadKumikoUiValue<BegunGlyphs>(projectId, UI_KEY)) ?? NONE
      await saveKumikoUiValue(
        projectId,
        UI_KEY,
        merge(stored, toChanges(stored))
      )
    })
    .catch(console.warn)
}

const withFlag = (glyph: BegunGlyph | undefined, isFinished?: boolean) => {
  const flagged = { ...glyph }
  if (isFinished) flagged.isFinished = true
  else delete flagged.isFinished
  return flagged
}

// Only a person says that it is finished, here or in another tab.
const keepFlags = (changes: BegunGlyphs, before: BegunGlyphs) =>
  Object.fromEntries(
    Object.entries(changes).map(([id, glyph]) => [
      id,
      withFlag(glyph, before[id]?.isFinished ?? glyph.isFinished),
    ])
  )

export const showBegunGlyphs = (projectId: string, changes: BegunGlyphs) =>
  useUnfinishedStore.setState((state) =>
    state.projectId === projectId && Object.keys(changes).length > 0
      ? { glyphs: merge(state.glyphs, keepFlags(changes, state.glyphs)) }
      : state
  )

export const keepBegunGlyphs = (projectId: string, changes: BegunGlyphs) => {
  if (Object.keys(changes).length === 0) return
  showBegunGlyphs(projectId, changes)
  save(projectId, (stored) => {
    const flags = Object.keys(changes).filter((id) => stored[id]?.isFinished)
    const { glyphs } = useUnfinishedStore.getState()
    showBegunGlyphs(
      projectId,
      Object.fromEntries(
        flags.map((id) => [id, withFlag(glyphs[id] ?? changes[id], true)])
      )
    )
    return keepFlags(changes, stored)
  })
}

const withCopy =
  (glyphId: string, layerId: string, copy: Copy) => (before: BegunGlyphs) => {
    const glyph = before[glyphId]
    const copies = { ...glyph?.copies, [layerId]: copy }
    return { [glyphId]: { ...glyph, copies } }
  }

export const showCopy = (
  projectId: string,
  ...place: Parameters<typeof withCopy>
) => {
  const { glyphs } = useUnfinishedStore.getState()
  showBegunGlyphs(projectId, withCopy(...place)(glyphs))
}

export const keepCopy = (
  projectId: string,
  ...place: Parameters<typeof withCopy>
) => {
  showCopy(projectId, ...place)
  save(projectId, withCopy(...place))
}

export const setFinished = (glyphIds: string[], isFinished: boolean) => {
  const { projectId, glyphs } = useUnfinishedStore.getState()
  if (!projectId) return
  const flag = (before: BegunGlyphs) =>
    Object.fromEntries(
      glyphIds.map((id) => [id, withFlag(before[id] ?? glyphs[id], isFinished)])
    )
  useUnfinishedStore.setState({ glyphs: merge(glyphs, flag(glyphs)) })
  save(projectId, flag)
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
