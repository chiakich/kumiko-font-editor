// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { GlyphData } from '@/domain'
import {
  AUTO_DRAFT_SAVE_AFTER_GESTURE_MS,
  AUTO_DRAFT_SAVE_DELAY_MS,
  AUTO_DRAFT_SAVE_MAX_HOLD_MS,
  AUTO_DRAFT_SAVE_MAX_WAIT_MS,
  startAutoDraftSave,
} from '@/hooks/startAutoDraftSave'
import i18n from '@/i18n'
import type { SaveDraftSnapshotInput } from '@/lib/project/draftSave'
import { useStore } from '@/store'

const saves = vi.hoisted(() => ({
  drafts: [] as SaveDraftSnapshotInput[],
  uiStates: 0,
  answer: (() => Promise.resolve()) as () => Promise<void>,
}))
vi.mock('@/lib/project/draftSaveWorkerClient', () => ({
  saveDraftSnapshotInWorker: (input: SaveDraftSnapshotInput) => {
    saves.drafts.push(input)
    return saves.answer()
  },
  saveProjectUiStateInWorker: async () => {
    saves.uiStates += 1
  },
}))

const LAYER = 'public.default'
const makeGlyph = (id: string): GlyphData => ({
  id,
  name: id,
  unicodes: [],
  activeLayerId: LAYER,
  layerOrder: [LAYER],
  layers: {
    [LAYER]: {
      id: LAYER,
      name: LAYER,
      paths: [],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width: 500, lsb: 0, rsb: 0 },
    },
  },
})

const store = () => useStore.getState()
const setWidth = (id: string, width: number) =>
  store().updateGlyphMetrics(id, { width })
const widthsSaved = (id: string) =>
  saves.drafts.map(
    ({ fontData }) => fontData.glyphs[id]?.layers?.[LAYER]?.metrics.width
  )
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const point = (type: string, pointerId = 1) =>
  window.dispatchEvent(new PointerEvent(type, { pointerId }))
const setVisibility = (state: DocumentVisibilityState) => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
}

let stop = () => {}
beforeEach(() => {
  vi.useFakeTimers()
  saves.drafts = []
  saves.uiStates = 0
  saves.answer = () => Promise.resolve()
  store().loadProjectState('auto-save', 'Auto save', {
    glyphOrder: ['A', 'B'],
    glyphs: { A: makeGlyph('A'), B: makeGlyph('B') },
  })
  stop = startAutoDraftSave()
})
afterEach(() => {
  stop()
  store().closeProjectState()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('saves after a pause', async () => {
  setWidth('A', 501)
  await pass(AUTO_DRAFT_SAVE_DELAY_MS - 1)
  expect(saves.drafts).toHaveLength(0)
  await pass(1)
  expect(widthsSaved('A')).toEqual([501])
  expect(store().isDirty).toBe(false)
  expect(store().persistenceStatus).toBe('saved')
})

it('saves again and again while one keeps working', async () => {
  for (let second = 1; second < 60; second += 1) {
    setWidth('A', 500 + second)
    await pass(1000)
  }
  expect(widthsSaved('A')).toEqual([520, 540])
  expect(
    AUTO_DRAFT_SAVE_MAX_WAIT_MS + AUTO_DRAFT_SAVE_MAX_HOLD_MS
  ).toBeLessThanOrEqual(30_000)
})

it('waits for the end of a gesture', async () => {
  setWidth('A', 501)
  point('pointerdown')
  await pass(AUTO_DRAFT_SAVE_DELAY_MS + 5000)
  expect(saves.drafts).toHaveLength(0)
  point('pointerup')
  setWidth('A', 502)
  await pass(AUTO_DRAFT_SAVE_DELAY_MS)
  expect(widthsSaved('A')).toEqual([502])
})

it('saves soon after a gesture that ends when a save is overdue', async () => {
  for (let second = 0; second < 18; second += 1) {
    setWidth('A', 600 + second)
    await pass(1000)
  }
  point('pointerdown')
  await pass(5000)
  setWidth('A', 700)
  point('pointerup')
  await pass(AUTO_DRAFT_SAVE_AFTER_GESTURE_MS)
  expect(widthsSaved('A')).toEqual([700])
})

it('does not wait for ever for a pointer or key that stays down', async () => {
  point('pointerdown')
  setWidth('A', 501)
  await pass(AUTO_DRAFT_SAVE_DELAY_MS + AUTO_DRAFT_SAVE_MAX_HOLD_MS)
  expect(saves.drafts).toHaveLength(1)

  let steps = 0
  while (saves.drafts.length === 1 && steps < 600) {
    steps += 1
    setWidth('A', 501 + steps)
    await pass(100)
  }
  expect(steps * 100).toBeGreaterThan(AUTO_DRAFT_SAVE_MAX_WAIT_MS)
  expect(steps * 100).toBeLessThanOrEqual(
    AUTO_DRAFT_SAVE_MAX_WAIT_MS + AUTO_DRAFT_SAVE_MAX_HOLD_MS + 200
  )
})

it('does not let opening glyphs put off a save', async () => {
  setWidth('A', 501)
  for (let second = 0; second < 10; second += 1) {
    store().setSelectedGlyphId(second % 2 ? 'A' : 'B')
    store().hydrateGlyphGeometry([makeGlyph('B')])
    await pass(1000)
  }
  expect(widthsSaved('A')).toEqual([501])
})

it('stores where one is without saving glyphs', async () => {
  store().setSelectedGlyphId('B')
  await pass(AUTO_DRAFT_SAVE_DELAY_MS)
  expect(saves).toMatchObject({ drafts: [], uiStates: 1 })
})

it('saves at once when the page is hidden, and only once', async () => {
  setWidth('A', 501)
  point('pointerdown')
  setVisibility('hidden')
  await pass(0)
  expect(widthsSaved('A')).toEqual([501])
  window.dispatchEvent(new Event('pagehide'))
  await pass(0)
  expect(widthsSaved('A')).toEqual([501])
  setVisibility('visible')
  await pass(AUTO_DRAFT_SAVE_MAX_WAIT_MS)
  expect(saves.drafts).toHaveLength(1)
})

it('saves while the browser asks whether to leave', async () => {
  const ask = () => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
  store().setSelectedGlyphId('B')
  expect(ask()).toBe(false)
  setWidth('A', 501)
  expect(ask()).toBe(true)
  await pass(0)
  expect(widthsSaved('A')).toEqual([501])
  expect(ask()).toBe(false)
})

it('keeps what is edited during a save for the next one', async () => {
  let finish = () => {}
  saves.answer = () => new Promise((resolve) => (finish = resolve))
  setWidth('A', 501)
  await pass(AUTO_DRAFT_SAVE_DELAY_MS)
  setWidth('A', 502)
  expect(widthsSaved('A')).toEqual([501])
  expect(store().persistenceStatus).toBe('queued')

  // A slow save is not joined by a second one.
  await pass(AUTO_DRAFT_SAVE_DELAY_MS)
  expect(saves.drafts).toHaveLength(1)
  finish()
  await pass(0)
  expect(store()).toMatchObject({
    isDirty: true,
    dirtyGlyphIds: ['A'],
    persistenceStatus: 'queued',
  })
  await pass(AUTO_DRAFT_SAVE_AFTER_GESTURE_MS)
  expect(widthsSaved('A')).toEqual([501, 502])
  finish()
  await pass(0)
  expect(store().isDirty).toBe(false)
})

it('does not repeat a failed save until something is edited or the page is left', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  saves.answer = () => Promise.reject(new Error('disk is full'))
  setWidth('A', 501)
  await pass(AUTO_DRAFT_SAVE_DELAY_MS)
  await pass(120_000)
  expect(saves.drafts).toHaveLength(1)

  store().setSelectedGlyphId('B')
  await pass(120_000)
  expect(saves.drafts).toHaveLength(1)
  expect(store()).toMatchObject({
    persistenceStatus: 'error',
    persistenceError: i18n.t('projectControl.localSaveRefused'),
  })

  setVisibility('hidden')
  await pass(120_000)
  expect(saves.drafts).toHaveLength(2)

  saves.answer = () => Promise.resolve()
  setWidth('B', 502)
  await pass(AUTO_DRAFT_SAVE_DELAY_MS)
  expect(saves.drafts.at(-1)?.dirtyGlyphIds).toEqual(['A', 'B'])
  expect(store().persistenceStatus).toBe('saved')
})

it('does not save twice when the page is left during a save', async () => {
  let finish = () => {}
  saves.answer = () => new Promise((resolve) => (finish = resolve))
  setWidth('A', 501)
  setVisibility('hidden')
  await pass(0)
  window.dispatchEvent(new Event('pagehide'))
  finish()
  await pass(AUTO_DRAFT_SAVE_MAX_WAIT_MS)
  expect(saves.drafts).toHaveLength(1)
})

it('never saves over another window', async () => {
  setWidth('A', 501)
  store().setSaveConflict('conflict')
  setWidth('A', 502)
  setVisibility('hidden')
  window.dispatchEvent(new Event('pagehide'))
  await pass(120_000)
  expect(saves.drafts).toHaveLength(0)
  expect(store().persistenceStatus).toBe('error')
})

it('saves a project that was loaded anew', async () => {
  setWidth('A', 501)
  await pass(AUTO_DRAFT_SAVE_DELAY_MS)
  store().loadProjectState('auto-save', 'Auto save', {
    glyphOrder: ['A'],
    glyphs: { A: makeGlyph('A') },
  })
  setWidth('A', 700)
  await pass(AUTO_DRAFT_SAVE_DELAY_MS)
  expect(widthsSaved('A')).toEqual([501, 700])
})
