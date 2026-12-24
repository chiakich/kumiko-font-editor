import 'fake-indexeddb/auto'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { GlyphData } from '@/domain'
import {
  applyProjectBroadcast,
  retrySave,
} from '@/features/common/projectUpdates/projectBroadcastUpdates'
import {
  flushCurrentDraft,
  requireSavedDraft,
} from '@/hooks/useFlushCurrentDraft'
import { replaceOpenProject } from '@/features/common/glyphInspector/utils/reloadProject'
import { saveDraftSnapshot } from '@/lib/project/draftSave'
import type { ProjectDraftSavedMessage } from '@/lib/project/projectBroadcast'
import {
  loadProjectDraftMetadata,
  loadProjectGlyphGeometryClosure,
  saveProjectDraft,
} from '@/lib/project/projectRepository'
import { useStore } from '@/store'
import { useContourLocks } from '@/store/contourLocks'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))
const heldRead = vi.hoisted(() => ({
  hold: null as null | { wait: Promise<void>; onRead: () => void },
}))
vi.mock('@/lib/project/projectRepository', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/lib/project/projectRepository')>()
  return {
    ...original,
    loadProjectDraftMetadata: async (id: string) => {
      const draft = await original.loadProjectDraftMetadata(id)
      const { hold } = heldRead
      heldRead.hold = null
      hold?.onRead()
      await hold?.wait
      return draft
    },
  }
})
vi.mock('@/lib/project/draftSaveWorkerClient', async () => {
  const { saveDraftSnapshot: save } = await import('@/lib/project/draftSave')
  return {
    saveDraftSnapshotInWorker: save,
    saveProjectUiStateInWorker: async () => {},
    prepareDraftSaveWorker: () => {},
  }
})

const LAYER = 'public.default'
const makeGlyph = (id: string, width = 500, component?: string): GlyphData => ({
  id,
  name: id,
  unicodes: [],
  activeLayerId: LAYER,
  layerOrder: [LAYER],
  layers: {
    [LAYER]: {
      id: LAYER,
      name: LAYER,
      type: 'master',
      associatedMasterId: LAYER,
      paths: [],
      componentRefs: component
        ? [
            {
              id: 'ref',
              glyphId: component,
              x: 0,
              y: 0,
              scaleX: 1,
              scaleY: 1,
              rotation: 0,
            },
          ]
        : [],
      anchors: [],
      guidelines: [],
      metrics: { width, lsb: 0, rsb: 0 },
    },
  },
})
const store = () => useStore.getState()
const widthOf = (id: string) =>
  store().fontData!.glyphs[id]?.layers?.[LAYER]?.metrics.width
const savedWidth = async (id: string) =>
  (await loadProjectGlyphGeometryClosure('p', [id])).find(
    (glyph) => glyph.id === id
  )?.layers![LAYER]!.metrics.width
const savedUnitsPerEm = async () =>
  (await loadProjectDraftMetadata('p'))!.fontData!.unitsPerEm

const message = (
  update: Partial<ProjectDraftSavedMessage>
): ProjectDraftSavedMessage => ({
  type: 'project-draft-saved',
  originId: 'other',
  projectId: 'p',
  revision: 1,
  projectChanged: false,
  uiStateChanged: false,
  glyphIds: [],
  deletedGlyphIds: [],
  savedAt: 1,
  ...update,
})

const saveInOtherTab = async (
  glyphs: GlyphData[],
  settings: { unitsPerEm?: number } = {}
) => {
  const draft = await loadProjectDraftMetadata('p')
  await saveDraftSnapshot({
    projectId: 'p',
    projectTitle: 'P',
    fontData: {
      ...draft!.fontData!,
      ...settings,
      glyphs: {
        ...draft!.fontData!.glyphs,
        ...Object.fromEntries(glyphs.map((glyph) => [glyph.id, glyph])),
      },
    },
    dirtyGlyphIds: glyphs.map((glyph) => glyph.id),
    deletedGlyphIds: [],
    projectQueued: settings.unitsPerEm !== undefined,
    glyphEditTimes: {},
    selectedLayerId: null,
  })
}

// The next read of the project takes until it is released.
const holdNextRead = () => {
  let release = () => {}
  const wait = new Promise<void>((resolve) => (release = resolve))
  const isRead = new Promise<void>((onRead) => {
    heldRead.hold = { wait, onRead }
  })
  return { isRead, release }
}

beforeEach(async () => {
  const glyphs = [makeGlyph('A'), makeGlyph('B'), makeGlyph('C', 500, 'A')]
  const fontData = {
    unitsPerEm: 1000,
    glyphOrder: ['A', 'B', 'C'],
    glyphs: Object.fromEntries(glyphs.map((glyph) => [glyph.id, glyph])),
  }
  await saveProjectDraft({ id: 'p', title: 'P', lastModified: 1, fontData })
  const draft = await loadProjectDraftMetadata('p')
  store().loadProjectState('p', 'P', draft!.fontData!)
  store().hydrateGlyphGeometry(glyphs)
  store().setSelectedGlyphId('A')
  store().setWorkspaceView('editor')
  await flushCurrentDraft()
})
afterEach(() => store().closeProjectState())

it('keeps settings another tab saved when only a glyph is saved here', async () => {
  await saveInOtherTab([], { unitsPerEm: 2048 })
  store().updateGlyphMetrics('A', { width: 700 })
  await flushCurrentDraft()
  expect(await savedUnitsPerEm()).toBe(2048)
  expect(await savedWidth('A')).toBe(700)
})

it('does not reload for what another tab is looking at', async () => {
  const before = store().fontData
  await applyProjectBroadcast(message({ uiStateChanged: true }))
  expect(store().fontData).toBe(before)
  expect(store().workspaceView).toBe('editor')
})

it('merges glyphs without touching unsaved ones they are built from', async () => {
  store().updateGlyphMetrics('A', { width: 700 })
  await saveInOtherTab([makeGlyph('C', 640, 'A')])
  await applyProjectBroadcast(message({ glyphIds: ['C'] }))
  expect([widthOf('A'), widthOf('C')]).toEqual([700, 640])
  expect(store().dirtyGlyphIds).toEqual(['A'])
  expect(store().workspaceView).toBe('editor')
})

it('keeps glyph edits while it loads new settings', async () => {
  store().updateGlyphMetrics('A', { width: 700 })
  await saveInOtherTab([], { unitsPerEm: 2048 })
  await applyProjectBroadcast(message({ projectChanged: true }))
  expect(store().fontData!.unitsPerEm).toBe(2048)
  expect(widthOf('A')).toBe(700)
  expect(store().dirtyGlyphIds).toEqual(['A'])
  expect(store().persistenceStatus).toBe('queued')
  expect(store().workspaceView).toBe('editor')

  await flushCurrentDraft()
  expect(await savedWidth('A')).toBe(700)
  expect(await savedUnitsPerEm()).toBe(2048)
})

it('holds saving after a conflict until the user decides', async () => {
  store().updateGlyphMetrics('A', { width: 700 })
  await saveInOtherTab([makeGlyph('A', 640)])
  await applyProjectBroadcast(message({ glyphIds: ['A'] }))
  expect(store().persistenceStatus).toBe('error')

  store().updateGlyphMetrics('A', { width: 710 })
  expect(store().persistenceStatus).toBe('error')
  store().setPersistenceStatus('saved')
  expect(store().persistenceStatus).toBe('error')
  expect(await flushCurrentDraft({ allowErrorRetry: true })).toBe(false)
  await expect(requireSavedDraft()).rejects.toThrow()
  expect(await savedWidth('A')).toBe(640)

  await retrySave()
  expect(await savedWidth('A')).toBe(710)
  expect(store().persistenceStatus).toBe('saved')
  store().updateGlyphMetrics('A', { width: 720 })
  expect(store().persistenceStatus).toBe('queued')
})

it('does not undo past a version from another tab', async () => {
  const history = () => useStore.temporal.getState()
  history().clear()
  store().updateGlyphMetrics('B', { width: 700 })
  store().updateGlyphMetrics('C', { width: 710 })
  store().updateGlyphMetrics('A', { width: 720 })
  await flushCurrentDraft()
  await saveInOtherTab([makeGlyph('C', 640, 'A')])
  await applyProjectBroadcast(message({ glyphIds: ['C'] }))
  expect(history().pastStates).toHaveLength(1)

  history().undo(3)
  expect([widthOf('A'), widthOf('B'), widthOf('C')]).toEqual([500, 700, 640])
})

it('takes the rest of the other version when a conflict is settled', async () => {
  store().updateGlyphMetrics('A', { width: 700 })
  await saveInOtherTab([makeGlyph('A', 640), makeGlyph('B', 641)], {
    unitsPerEm: 2048,
  })
  await applyProjectBroadcast(
    message({ glyphIds: ['A', 'B'], projectChanged: true })
  )
  expect([widthOf('A'), widthOf('B')]).toEqual([700, 641])

  await saveInOtherTab([makeGlyph('C', 642, 'A')])
  await retrySave()
  expect(store().fontData!.unitsPerEm).toBe(2048)
  expect(store().persistenceStatus).toBe('saved')
  expect(await savedWidth('A')).toBe(700)
})

it('does not mistake typing during a slow load for a conflict', async () => {
  await saveInOtherTab([], { unitsPerEm: 2048 })
  const update = applyProjectBroadcast(message({ projectChanged: true }))
  for (const width of [701, 702, 703]) {
    store().updateGlyphMetrics('A', { width })
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  await update
  expect(store().hasSaveConflict).toBe(false)
  expect(store().fontData!.unitsPerEm).toBe(2048)
  expect(widthOf('A')).toBe(703)
})

it('keeps new settings when a glyph is saved at the same time', async () => {
  for (let round = 0; round < 20; round += 1) {
    const unitsPerEm = 2000 + round
    store().updateGlyphMetrics('A', { width: 600 + round })
    await Promise.all([saveInOtherTab([], { unitsPerEm }), flushCurrentDraft()])
    expect(await savedUnitsPerEm()).toBe(unitsPerEm)
  }
})

it('loads settings that arrive while a conflict is being settled', async () => {
  store().updateGlyphMetrics('A', { width: 700 })
  await saveInOtherTab([makeGlyph('A', 640)])
  await applyProjectBroadcast(message({ glyphIds: ['A'] }))

  const read = holdNextRead()
  const retry = retrySave()
  await read.isRead
  heldRead.hold = null
  await saveInOtherTab([], { unitsPerEm: 2048 })
  const update = applyProjectBroadcast(message({ projectChanged: true }))
  read.release()
  await Promise.all([retry, update])
  expect(store().hasSaveConflict).toBe(false)
  expect(store().fontData!.unitsPerEm).toBe(2048)
})

it('keeps a sync here from being covered by an earlier read', async () => {
  let isSynced = () => {}
  const syncing = new Promise<void>((resolve) => (isSynced = resolve))
  const sync = replaceOpenProject('p', async () => {
    await syncing
    await saveInOtherTab([], { unitsPerEm: 3000 })
  })
  const read = holdNextRead()
  const update = applyProjectBroadcast(message({ projectChanged: true }))
  await Promise.race([
    read.isRead,
    new Promise((resolve) => setTimeout(resolve, 20)),
  ])
  isSynced()
  await Promise.race([sync, new Promise((resolve) => setTimeout(resolve, 50))])
  read.release()
  await Promise.all([sync, update])
  expect(store().fontData!.unitsPerEm).toBe(3000)
})

it('does not replace the project while a conflict is open', async () => {
  store().updateGlyphMetrics('B', { width: 700 })
  await saveInOtherTab([makeGlyph('B', 640)])
  await applyProjectBroadcast(message({ glyphIds: ['B'] }))
  const replace = vi.fn(async () => {})
  await expect(replaceOpenProject('p', replace)).rejects.toThrow()
  expect(replace).not.toHaveBeenCalled()
  expect(widthOf('B')).toBe(700)
  expect(store().dirtyGlyphIds).toEqual(['B'])
})

it('drops the locks of glyphs that come from another tab', async () => {
  const locks = { layers: { [LAYER]: ['p0'] }, isIsolated: false }
  useContourLocks.setState({ glyphs: { A: locks, B: locks } })
  await saveInOtherTab([makeGlyph('A', 700)])
  await applyProjectBroadcast(message({ glyphIds: ['A'] }))
  expect(widthOf('A')).toBe(700)
  expect(useContourLocks.getState().glyphs).toEqual({ B: locks })
})
