import { buildProjectSyncReport } from '@/lib/github/sync'
import { useStore } from '@/store'
import type { GlobalState } from '@/store/types'

type EditState = Pick<
  GlobalState,
  | 'projectId'
  | 'dirtyGlyphIds'
  | 'deletedGlyphIds'
  | 'localDeletedGlyphIds'
  | 'glyphEditTimes'
  | 'projectEditTimes'
  | 'persistenceQueue'
>

export interface ComparisonStart {
  time: number
  // Not saved by then, and only what is saved gets compared.
  unsavedGlyphIds: string[]
  isProjectUnsaved: boolean
  deletedGlyphIds: string[]
}

export const readComparisonStart = (
  state: EditState,
  time = Date.now()
): ComparisonStart => ({
  time,
  unsavedGlyphIds: [...state.dirtyGlyphIds, ...state.deletedGlyphIds],
  isProjectUnsaved: state.persistenceQueue.projectQueued,
  deletedGlyphIds: [...state.localDeletedGlyphIds],
})

export const buildComparedReport = async (projectId: string) => {
  const start = readComparisonStart(useStore.getState())
  const report = await buildProjectSyncReport({ projectId })
  return report && { ...report, start }
}

export const listGlyphsEditedSince = (
  start: ComparisonStart,
  state: Pick<EditState, 'glyphEditTimes' | 'localDeletedGlyphIds'>,
  changedGlyphIds: readonly string[]
) => {
  const unsaved = new Set(start.unsavedGlyphIds)
  const deletedBefore = new Set(start.deletedGlyphIds)
  const deleted = new Set(state.localDeletedGlyphIds)
  return changedGlyphIds.filter(
    (id) =>
      unsaved.has(id) ||
      (state.glyphEditTimes[id] ?? 0) >= start.time ||
      (deleted.has(id) && !deletedBefore.has(id))
  )
}

export const isProjectEditedSince = (
  start: ComparisonStart,
  projectEditTime = 0
) => start.isProjectUnsaved || projectEditTime >= start.time
