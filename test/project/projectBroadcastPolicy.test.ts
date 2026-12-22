import { describe, expect, it } from 'vitest'
import type { ProjectDraftSavedMessage } from '@/lib/project/projectBroadcast'
import { getProjectBroadcastAction } from '@/lib/project/projectBroadcastPolicy'

const actionFor = (
  local: { dirty?: string[]; deleted?: string[]; projectQueued?: boolean },
  message: Partial<ProjectDraftSavedMessage>
) =>
  getProjectBroadcastAction(
    {
      dirtyGlyphIds: local.dirty ?? [],
      deletedGlyphIds: local.deleted ?? [],
      persistenceQueue: { projectQueued: local.projectQueued ?? false },
    },
    {
      type: 'project-draft-saved',
      originId: 'tab-a',
      projectId: 'project-a',
      revision: 1,
      projectChanged: false,
      uiStateChanged: false,
      glyphIds: [],
      deletedGlyphIds: [],
      savedAt: 10,
      ...message,
    }
  )

describe('project broadcast policy', () => {
  it('ignores what another tab is looking at', () => {
    expect(actionFor({}, { uiStateChanged: true })).toBe('ignore')
    expect(actionFor({ dirty: ['A'] }, { uiStateChanged: true })).toBe('ignore')
  })

  it('merges glyphs that are not being changed here', () => {
    expect(actionFor({}, { glyphIds: ['A'] })).toBe('merge')
    expect(actionFor({ dirty: ['B'] }, { glyphIds: ['A'] })).toBe('merge')
    expect(
      actionFor({ dirty: ['B'], projectQueued: true }, { glyphIds: ['A'] })
    ).toBe('merge')
  })

  it('reports glyphs changed in both tabs', () => {
    expect(actionFor({ dirty: ['A'] }, { glyphIds: ['A'] })).toBe('conflict')
    expect(actionFor({ dirty: ['A'] }, { deletedGlyphIds: ['A'] })).toBe(
      'conflict'
    )
    expect(actionFor({ deleted: ['A'] }, { glyphIds: ['A'] })).toBe('conflict')
  })

  it('loads new settings unless settings were changed here too', () => {
    expect(actionFor({}, { projectChanged: true })).toBe('reload')
    expect(actionFor({ dirty: ['A'] }, { projectChanged: true })).toBe('reload')
    expect(actionFor({ projectQueued: true }, { projectChanged: true })).toBe(
      'conflict'
    )
  })

  it('reports a sync while glyphs are unsaved here', () => {
    const sync = { projectChanged: true, revision: null }
    expect(actionFor({}, sync)).toBe('reload')
    expect(actionFor({ dirty: ['A'] }, sync)).toBe('conflict')
  })
})
