import type { ProjectDraftSavedMessage } from '@/lib/project/projectBroadcast'

export interface ProjectBroadcastLocalState {
  dirtyGlyphIds: string[]
  deletedGlyphIds: string[]
  persistenceQueue: { projectQueued: boolean }
}

export type ProjectBroadcastAction = 'ignore' | 'conflict' | 'merge' | 'reload'

export const getProjectBroadcastAction = (
  {
    dirtyGlyphIds,
    deletedGlyphIds,
    persistenceQueue,
  }: ProjectBroadcastLocalState,
  message: ProjectDraftSavedMessage
): ProjectBroadcastAction => {
  const savedGlyphIds = [...message.glyphIds, ...message.deletedGlyphIds]
  if (!message.projectChanged && savedGlyphIds.length === 0) {
    return 'ignore'
  }

  const unsavedGlyphIds = new Set([...dirtyGlyphIds, ...deletedGlyphIds])
  if (savedGlyphIds.some((glyphId) => unsavedGlyphIds.has(glyphId))) {
    return 'conflict'
  }
  if (!message.projectChanged) {
    return 'merge'
  }
  // A sync replaces the project without naming the glyphs it changed.
  const isReplacement = message.revision === null
  return persistenceQueue.projectQueued ||
    (isReplacement && unsavedGlyphIds.size > 0)
    ? 'conflict'
    : 'reload'
}
