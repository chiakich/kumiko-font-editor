import {
  saveDraftSnapshotInWorker,
  saveProjectUiStateInWorker,
} from '@/lib/project/draftSaveWorkerClient'
import { describeDatabaseError } from '@/lib/project/databaseErrorText'
import { GlyphSaveError } from '@/lib/project/glyphSaveError'
import i18n from '@/i18n'
import { getGlyphDisplayCharacter } from '@/lib/glyph/glyphCategories'
import { publishProjectDraftSaved } from '@/lib/project/projectBroadcast'
import type { GlyphEditTimes } from '@/lib/glyph/glyphEditTimes'
import type { FontData } from '@/domain'
import type { PersistenceStatus } from '@/lib/project/persistenceStatus'
import type { KumikoProjectUiState } from '@/lib/project/projectTypes'

export interface FlushPendingDraftInput {
  // Asked when the turn of this save comes, which can be much later.
  canSave?: () => boolean
  projectId: string
  projectTitle: string
  fontData: FontData
  projectQueued?: boolean
  uiStateQueued?: boolean
  projectUiState?: KumikoProjectUiState | null
  dirtyGlyphIds: string[]
  deletedGlyphIds: string[]
  persistenceRevision?: number
  glyphEditTimes: GlyphEditTimes
  selectedLayerId: string | null
  setPersistenceStatus: (
    status: PersistenceStatus,
    error?: string | null
  ) => void
  markDraftSaved: (
    savedDirtyIds?: string[],
    savedDeletedIds?: string[],
    savedRevision?: number
  ) => void
}

const getErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback

const MAX_NAMED_GLYPHS = 5

const describeGlyphSaveError = (
  { glyphIds, message }: GlyphSaveError,
  fontData: FontData
) =>
  i18n.t('projectControl.localSaveGlyphsFailed', {
    count: glyphIds.length,
    glyphs:
      glyphIds
        .slice(0, MAX_NAMED_GLYPHS)
        .map((id) => {
          const glyph = fontData.glyphs[id]
          return (glyph && getGlyphDisplayCharacter(glyph)) ?? id
        })
        .join('、') + (glyphIds.length > MAX_NAMED_GLYPHS ? '…' : ''),
    reason: message,
  })

const projectFlushChains = new Map<string, Promise<unknown>>()
const projectReplacements = new Map<string, Promise<unknown>>()

export const createDraftPersistenceFontDataSnapshot = (
  fontData: FontData,
  dirtyGlyphIds: readonly string[]
): FontData => {
  const glyphs: FontData['glyphs'] = {}
  for (const glyphId of new Set(dirtyGlyphIds)) {
    const glyph = fontData.glyphs[glyphId]
    if (glyph) {
      glyphs[glyphId] = glyph
    }
  }
  return {
    ...fontData,
    glyphOrder: fontData.glyphOrder ?? Object.keys(fontData.glyphs),
    glyphs,
  }
}

export const hasPendingDraftChanges = ({
  projectQueued,
  uiStateQueued,
  dirtyGlyphIds,
  deletedGlyphIds,
}: Pick<
  FlushPendingDraftInput,
  'projectQueued' | 'uiStateQueued' | 'dirtyGlyphIds' | 'deletedGlyphIds'
>) =>
  Boolean(projectQueued) ||
  Boolean(uiStateQueued) ||
  dirtyGlyphIds.length > 0 ||
  deletedGlyphIds.length > 0

const flushPendingDraftNow = async ({
  canSave = () => true,
  projectId,
  projectTitle,
  fontData,
  projectQueued = false,
  uiStateQueued = false,
  projectUiState = null,
  dirtyGlyphIds,
  deletedGlyphIds,
  persistenceRevision,
  glyphEditTimes,
  selectedLayerId,
  setPersistenceStatus,
  markDraftSaved,
}: FlushPendingDraftInput) => {
  if (
    !canSave() ||
    !hasPendingDraftChanges({
      projectQueued,
      uiStateQueued,
      dirtyGlyphIds,
      deletedGlyphIds,
    })
  ) {
    return false
  }

  const settleSaved = (failedGlyphIds: string[] = []) => {
    const failed = new Set(failedGlyphIds)
    const savedGlyphIds = dirtyGlyphIds.filter((id) => !failed.has(id))
    // Deletions wait until every glyph is stored.
    const savedDeletedIds = failed.size > 0 ? [] : deletedGlyphIds
    markDraftSaved(savedGlyphIds, savedDeletedIds, persistenceRevision)
    if (failed.size === 0) {
      setPersistenceStatus('saved')
    }
    publishProjectDraftSaved({
      projectId,
      revision: persistenceRevision ?? null,
      projectChanged: projectQueued,
      uiStateChanged: uiStateQueued,
      glyphIds: savedGlyphIds,
      deletedGlyphIds: savedDeletedIds,
    })
  }

  try {
    setPersistenceStatus('saving')
    if (
      uiStateQueued &&
      !projectQueued &&
      dirtyGlyphIds.length === 0 &&
      deletedGlyphIds.length === 0
    ) {
      await saveProjectUiStateInWorker({ projectId, projectUiState })
    } else {
      await saveDraftSnapshotInWorker({
        projectId,
        projectTitle,
        fontData: createDraftPersistenceFontDataSnapshot(
          fontData,
          dirtyGlyphIds
        ),
        dirtyGlyphIds,
        deletedGlyphIds,
        projectQueued,
        projectUiState,
        glyphEditTimes,
        selectedLayerId,
      })
    }
    settleSaved()
    return true
  } catch (cause) {
    let error = cause
    if (cause instanceof GlyphSaveError) {
      settleSaved(cause.glyphIds)
      error = new Error(describeGlyphSaveError(cause, fontData), { cause })
    }
    const databaseError = describeDatabaseError(cause)
    if (databaseError) error = new Error(databaseError, { cause })
    setPersistenceStatus(
      'error',
      getErrorMessage(error, 'Unable to save project draft.')
    )
    throw error
  }
}

// What changes in the open project meanwhile is dropped.
export const isProjectBeingReplaced = (projectId: string) =>
  projectReplacements.has(projectId)

// For tasks that rewrite the stored project and then reload it.
export const withDraftSavesHeld = async <T>(
  projectId: string,
  task: () => Promise<T>
) => {
  const previous = [
    projectFlushChains.get(projectId),
    projectReplacements.get(projectId),
  ]
  const current = (async () => {
    await Promise.allSettled(previous)
    return task()
  })()
  projectReplacements.set(projectId, current)

  try {
    return await current
  } finally {
    if (projectReplacements.get(projectId) === current) {
      projectReplacements.delete(projectId)
    }
  }
}

// No save or sync can finish while the task runs, so what it reads stays current.
export const runBetweenDraftSaves = async <T>(
  projectId: string,
  task: () => Promise<T>
) => {
  const previous = [
    projectFlushChains.get(projectId),
    projectReplacements.get(projectId),
  ]
  const current = (async () => {
    await Promise.allSettled(previous)
    return task()
  })()
  projectFlushChains.set(projectId, current)

  try {
    return await current
  } finally {
    if (projectFlushChains.get(projectId) === current) {
      projectFlushChains.delete(projectId)
    }
  }
}

export const flushPendingDraft = async (input: FlushPendingDraftInput) => {
  const replacement = projectReplacements.get(input.projectId)
  if (replacement) {
    // This input holds the version being replaced; saving it would undo that.
    await replacement.catch(() => {})
    return false
  }

  return runBetweenDraftSaves(input.projectId, () =>
    flushPendingDraftNow(input)
  )
}
