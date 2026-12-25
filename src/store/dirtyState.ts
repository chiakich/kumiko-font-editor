import type { GlobalState } from '@/store/types'

const markPersistenceQueued = (state: GlobalState) => {
  state.isDirty = true
  if (state.hasSaveConflict) {
    return
  }
  state.persistenceStatus = 'queued'
  state.persistenceError = null
  state.persistenceQueue.status = 'queued'
  state.persistenceQueue.lastError = null
}

const nextPersistenceRevision = (state: GlobalState) => {
  state.persistenceQueue.revision += 1
  return state.persistenceQueue.revision
}

const addAll = (values: string[], added: readonly string[]) => {
  const known = new Set(values)
  const missing = added.filter((value) => !known.has(value))
  return missing.length > 0 ? [...values, ...missing] : values
}

const removeAll = (values: string[], removed: ReadonlySet<string>) =>
  values.some((value) => removed.has(value))
    ? values.filter((value) => !removed.has(value))
    : values

export const markProjectDirty = (state: GlobalState) => {
  const revision = nextPersistenceRevision(state)
  markPersistenceQueued(state)
  state.hasLocalChanges = true
  state.persistenceQueue.projectQueued = true
  state.persistenceQueue.projectRevision = revision
  if (state.projectId) state.projectEditTimes[state.projectId] = Date.now()
}

export const markUiStateDirty = (state: GlobalState) => {
  const revision = nextPersistenceRevision(state)
  state.isDirty = true
  // Work that failed to save stays reported while one looks around.
  if (state.persistenceStatus !== 'error') {
    markPersistenceQueued(state)
  }
  state.persistenceQueue.uiStateQueued = true
  state.persistenceQueue.uiStateRevision = revision
}

export const markGlyphsDirty = (
  state: GlobalState,
  glyphIds: readonly string[]
) => {
  if (glyphIds.length === 0) {
    return
  }
  const revision = nextPersistenceRevision(state)
  markPersistenceQueued(state)
  state.hasLocalChanges = true
  const queue = state.persistenceQueue
  const editedAt = Date.now()
  for (const glyphId of glyphIds) {
    state.glyphEditTimes[glyphId] = editedAt
    queue.glyphRevisions[glyphId] = revision
    delete queue.deletedGlyphRevisions[glyphId]
  }
  state.dirtyGlyphIds = addAll(state.dirtyGlyphIds, glyphIds)
  state.localDirtyGlyphIds = addAll(state.localDirtyGlyphIds, glyphIds)
  queue.glyphIds = addAll(queue.glyphIds, glyphIds)
  queue.deletedGlyphIds = removeAll(queue.deletedGlyphIds, new Set(glyphIds))
}

export const markGlyphDirty = (state: GlobalState, glyphId: string) =>
  markGlyphsDirty(state, [glyphId])

// An added glyph is dirty and must drop any pending deletion of the same id.
export const markGlyphsAdded = (
  state: GlobalState,
  glyphIds: readonly string[]
) => {
  if (glyphIds.length === 0) {
    return
  }
  markGlyphsDirty(state, glyphIds)
  markProjectDirty(state)
  const added = new Set(glyphIds)
  state.deletedGlyphIds = removeAll(state.deletedGlyphIds, added)
  state.localDeletedGlyphIds = removeAll(state.localDeletedGlyphIds, added)
}

export const markGlyphAdded = (state: GlobalState, glyphId: string) =>
  markGlyphsAdded(state, [glyphId])

// A deleted glyph drops its dirty/edit-time tracking and is queued for removal.
export const markGlyphsDeleted = (
  state: GlobalState,
  glyphIds: readonly string[]
) => {
  if (glyphIds.length === 0) {
    return
  }
  const revision = nextPersistenceRevision(state)
  markPersistenceQueued(state)
  state.hasLocalChanges = true
  const queue = state.persistenceQueue
  for (const glyphId of glyphIds) {
    delete state.glyphEditTimes[glyphId]
    delete queue.glyphRevisions[glyphId]
    queue.deletedGlyphRevisions[glyphId] = revision
  }
  const deleted = new Set(glyphIds)
  state.dirtyGlyphIds = removeAll(state.dirtyGlyphIds, deleted)
  state.localDirtyGlyphIds = removeAll(state.localDirtyGlyphIds, deleted)
  queue.glyphIds = removeAll(queue.glyphIds, deleted)
  state.deletedGlyphIds = addAll(state.deletedGlyphIds, glyphIds)
  state.localDeletedGlyphIds = addAll(state.localDeletedGlyphIds, glyphIds)
  queue.deletedGlyphIds = addAll(queue.deletedGlyphIds, glyphIds)
  markProjectDirty(state)
}

export const markGlyphDeleted = (state: GlobalState, glyphId: string) =>
  markGlyphsDeleted(state, [glyphId])
