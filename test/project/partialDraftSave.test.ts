import 'fake-indexeddb/auto'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toaster } from '@/components/ui/toaster'
import type { GlyphData, GlyphLayerData } from '@/domain'
import { watchDatabase } from '@/features/common/projectUpdates/databaseNotices'
import { shouldBlockBeforeUnload } from '@/hooks/startAutoDraftSave'
import {
  flushCurrentDraft,
  requireSavedDraft,
} from '@/hooks/useFlushCurrentDraft'
import i18n from '@/i18n'
import {
  loadKumikoGlyphRecord,
  loadKumikoProjectRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { openDatabase } from '@/lib/project/persistence'
import { publishProjectDraftSaved } from '@/lib/project/projectBroadcast'
import { saveProjectDraft } from '@/lib/project/projectRepository'
import { useStore } from '@/store'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))
vi.mock('@/lib/project/projectBroadcast', () => ({
  publishProjectDraftSaved: vi.fn(),
}))

type Listener = (event: { data: unknown }) => void
const listeners: Listener[] = []
const workerScope = {
  onmessage: null as null | ((event: { data: unknown }) => Promise<void>),
  postMessage: (data: unknown) =>
    listeners.forEach((listener) => listener({ data: structuredClone(data) })),
}
vi.stubGlobal('self', workerScope)
vi.stubGlobal(
  'Worker',
  class {
    addEventListener(type: string, listener: Listener) {
      if (type === 'message') listeners.push(listener)
    }
    async postMessage(data: unknown) {
      const message = structuredClone(data)
      await import('@/workers/draftSaveWorker')
      await workerScope.onmessage?.({ data: message })
    }
  }
)

const LAYER = 'public.default'
const makeGlyph = (id: string, unicodes: string[] = []): GlyphData => ({
  id,
  name: id,
  unicodes,
  activeLayerId: LAYER,
  layerOrder: [LAYER],
  layers: {
    [LAYER]: {
      id: LAYER,
      name: LAYER,
      type: 'master',
      associatedMasterId: LAYER,
      paths: [],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width: 500, lsb: 0, rsb: 0 },
    },
  },
})
const store = () => useStore.getState()
const savedWidth = async (id: string) =>
  (await loadKumikoGlyphRecord(['p', id]))?.layers[LAYER].metrics.width
const setPaths = (id: string, paths: GlyphLayerData['paths'] | null) =>
  useStore.setState((state) => {
    state.fontData!.glyphs[id].layers![LAYER].paths = paths as never
  })

beforeEach(async () => {
  vi.mocked(publishProjectDraftSaved).mockClear()
  const fontData = {
    unitsPerEm: 1000,
    glyphOrder: ['A', 'uni53E3', 'C'],
    glyphs: {
      A: makeGlyph('A', ['0041']),
      uni53E3: makeGlyph('uni53E3', ['53E3']),
      C: makeGlyph('C'),
    },
  }
  await saveProjectDraft({ id: 'p', title: 'P', lastModified: 1, fontData })
  store().loadProjectState('p', 'P', fontData)
})
afterEach(() => store().closeProjectState())

it('stores the other glyphs and keeps the failed one unsaved', async () => {
  store().updateGlyphMetrics('A', { width: 700 })
  store().updateGlyphMetrics('uni53E3', { width: 700 })
  setPaths('uni53E3', null)
  store().updateFontInfo({ fontInfo: { familyName: 'New' } })

  await expect(requireSavedDraft()).rejects.toThrow('口')

  expect(await savedWidth('A')).toBe(700)
  expect(await savedWidth('uni53E3')).toBe(500)
  expect((await loadKumikoProjectRecord('p'))!.fontInfo).toEqual({
    familyName: 'New',
  })
  const { dirtyGlyphIds, isDirty, persistenceStatus, persistenceError } =
    store()
  expect(dirtyGlyphIds).toEqual(['uni53E3'])
  expect(persistenceStatus).toBe('error')
  expect(persistenceError).toContain('口')
  expect(persistenceError).not.toContain('A')
  expect(store().persistenceQueue.projectQueued).toBe(false)
  expect(
    shouldBlockBeforeUnload({
      isDirty,
      persistenceQueue: store().persistenceQueue,
      persistenceStatus,
    })
  ).toBe(true)
  expect(publishProjectDraftSaved).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ glyphIds: ['A'], projectChanged: true })
  )

  store().updateGlyphMetrics('C', { width: 700 })
  await expect(flushCurrentDraft()).rejects.toThrow('口')
  expect(await savedWidth('C')).toBe(700)

  setPaths('uni53E3', [])
  await requireSavedDraft()
  expect(await savedWidth('uni53E3')).toBe(700)
  expect(store().persistenceStatus).toBe('saved')
  expect(store().isDirty).toBe(false)
})

it('keeps the stored glyph when its renamed version cannot be stored', async () => {
  store().renameGlyph('C', 'D')
  setPaths('D', null)

  await expect(flushCurrentDraft()).rejects.toThrow('D')
  expect(await savedWidth('C')).toBe(500)
  expect(store().deletedGlyphIds).toEqual(['C'])
  expect(store().persistenceQueue.projectQueued).toBe(true)

  setPaths('D', [])
  await requireSavedDraft()
  expect(await savedWidth('C')).toBeUndefined()
  expect(await savedWidth('D')).toBe(500)
  expect((await loadKumikoProjectRecord('p'))!.glyphOrder).toEqual([
    'A',
    'uni53E3',
    'D',
  ])
})

it('names a glyph whose details cannot be stored', async () => {
  const database = await openDatabase()
  const transaction = database.transaction('kumiko_glyphs', 'readwrite')
  transaction.objectStore('kumiko_glyphs').put({
    projectId: 'p',
    glyphId: 'C',
    unicodeKeys: [],
    componentRefKeys: [],
  })
  await new Promise((resolve) => (transaction.oncomplete = resolve))
  useStore.setState((state) => {
    delete state.fontData!.glyphs.C.layers
  })
  store().setGlyphColor('C', [1, 0, 0, 1])
  store().updateGlyphMetrics('A', { width: 700 })

  await expect(flushCurrentDraft()).rejects.toThrow('C')
  expect(await savedWidth('A')).toBe(700)
  expect(store().dirtyGlyphIds).toEqual(['C'])
})

it('saves settings and deletions of a project with outline-like names', async () => {
  const project = (await loadKumikoProjectRecord('p'))!
  const sourceData = {
    ufo: {
      ufos: [
        {
          ufoId: 'u',
          relativePath: 'A.ufo',
          defaultLayerId: LAYER,
          layers: [],
          contents: { points: 'points.glif' },
          glyphOrder: [],
          libExtra: { 'com.tool': { components: [1] } },
        },
      ],
    },
  }
  await saveKumikoProjectRecord({ ...project, sourceData })
  store().updateFontInfo({ fontInfo: { familyName: 'New' } })
  store().deleteGlyphs(['C'])
  store().updateGlyphMetrics('A', { width: 700 })

  await requireSavedDraft()
  expect(await savedWidth('A')).toBe(700)
  expect(await savedWidth('C')).toBeUndefined()
  expect((await loadKumikoProjectRecord('p'))!).toMatchObject({
    fontInfo: { familyName: 'New' },
    sourceData,
  })
})

it('saves again after the browser closed the database', async () => {
  ;(await openDatabase()).close()
  store().updateGlyphMetrics('A', { width: 700 })
  await requireSavedDraft()
  expect(await savedWidth('A')).toBe(700)
})

it('says in plain words why a save failed, and what stays unsaved', async () => {
  const messages: string[] = []
  const toast = vi.spyOn(toaster, 'create').mockImplementation((options) => {
    messages.push(String(options.description))
    return ''
  })
  const stop = watchDatabase()
  store().updateGlyphMetrics('A', { width: 700 })
  const database = await openDatabase()
  const open = database.transaction.bind(database)
  const transaction = vi.spyOn(database, 'transaction')
  const failWith = (name: string) =>
    transaction.mockImplementation(((stores: string | string[]) => {
      if (Array.isArray(stores)) throw new DOMException('Internal error', name)
      return open(stores)
    }) as never)

  failWith('UnknownError')
  await expect(requireSavedDraft()).rejects.toThrow(
    i18n.t('projectControl.localSaveRefused')
  )
  failWith('QuotaExceededError')
  await expect(requireSavedDraft()).rejects.toThrow(
    i18n.t('projectControl.localSaveNoSpace')
  )
  expect(store().persistenceError).not.toContain('Internal')

  const announce = async () => {
    const event = Object.assign(new Event('versionchange'), { newVersion: 99 })
    const count = messages.length
    database.onversionchange?.(event as IDBVersionChangeEvent)
    await vi.waitUntil(() => messages.length > count)
    return messages.at(-1)
  }
  expect(await announce()).toBe(i18n.t('database.outdatedUnsavedDescription'))
  transaction.mockRestore()
  stop()
  toast.mockRestore()
  await requireSavedDraft()
})
