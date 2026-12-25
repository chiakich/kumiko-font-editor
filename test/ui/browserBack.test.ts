// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { followBrowserBack } from '@/hooks/useBrowserBack'
import { useStore } from '@/store'

const store = () => useStore.getState()

// Like the history of a browser, which tells of a step back a moment later.
let entries: unknown[] = []
let index = 0
const go = async (step: number) => {
  await Promise.resolve()
  index += step
  if (entries[index] === undefined) throw new Error('left the program')
  window.dispatchEvent(new PopStateEvent('popstate', { state: entries[index] }))
}
let stop = () => {}

const start = () => {
  vi.stubGlobal('history', {
    get state() {
      return entries[index]
    },
    pushState: (state: unknown) => {
      entries = [...entries.slice(0, index + 1), state]
      index += 1
    },
    replaceState: (state: unknown) => {
      entries[index] = state
    },
    back: () => void go(-1),
  })
  stop = followBrowserBack()
}

beforeEach(() => {
  entries = [null]
  index = 0
  store().loadProjectState('back', 'Back', { glyphOrder: [], glyphs: {} })
  start()
})
afterEach(() => {
  stop()
  store().closeProjectState()
  vi.unstubAllGlobals()
})

it('goes back from the editor to the overview, and forward again', async () => {
  store().setEditorTextState('', ['A'], 1, 0)
  store().setWorkspaceView('editor')
  await go(-1)
  expect(store().workspaceView).toBe('overview')
  await go(1)
  expect(store().workspaceView).toBe('editor')
})

it('leaves no step behind when one returns with the button', async () => {
  for (let round = 0; round < 3; round += 1) {
    store().setWorkspaceView('editor')
    store().setWorkspaceView('overview')
    await Promise.resolve()
    await Promise.resolve()
  }
  expect(index).toBe(0)
  expect(store().workspaceView).toBe('overview')
})

it('goes back to the overview in one step after the features', async () => {
  store().setWorkspaceView('editor')
  store().setWorkspaceView('features')
  await go(-1)
  expect(index).toBe(0)
  expect(store().workspaceView).toBe('overview')
})

it('drops the step when the project is closed or the page loaded again', async () => {
  store().setWorkspaceView('editor')
  store().closeProjectState()
  await Promise.resolve()
  await Promise.resolve()
  expect(index).toBe(0)

  stop()
  entries = [null, { kumikoView: 'editor' }]
  index = 1
  start()
  await Promise.resolve()
  await Promise.resolve()
  expect(index).toBe(0)
})
