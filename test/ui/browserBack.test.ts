// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { followBrowserBack } from '@/hooks/useBrowserBack'
import type { GlyphData } from '@/domain'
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
const glyph = (name: string) =>
  ({
    id: name,
    name,
    unicodes: [name.charCodeAt(0).toString(16)],
  }) as unknown as GlyphData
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
  store().loadProjectState('back', 'Back', {
    glyphOrder: ['A', 'B'],
    glyphs: { A: glyph('A'), B: glyph('B') },
  })
  useStore.temporal.getState().clear()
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

// The canvas goes by the line and the panel by the selection.
const shown = () => {
  const { editorActiveGlyphIndex, editorGlyphIds, selectedGlyphId } = store()
  return [editorGlyphIds[editorActiveGlyphIndex], selectedGlyphId]
}
const openAndGoBack = async () => {
  store().setEditorTextState('A', ['A'], 1, 0)
  store().setWorkspaceView('editor')
  await go(-1)
}

it('shows one glyph after another was selected in between', async () => {
  await openAndGoBack()
  store().setSelectedGlyphId('B')
  await go(1)
  expect(store().workspaceView).toBe('editor')
  expect(shown()).toEqual(['A', 'A'])
})

it('shows a glyph that was renamed in between', async () => {
  await openAndGoBack()
  store().renameGlyph('A', 'C')
  store().setSelectedGlyphId('B')
  await go(1)
  expect(shown()).toEqual(['C', 'C'])
})

it('stays in the overview when the glyph is gone', async () => {
  await openAndGoBack()
  store().setSelectedGlyphId('B')
  store().deleteGlyphs(['A'])
  await go(1)
  await Promise.resolve()
  await Promise.resolve()
  expect(store().workspaceView).toBe('overview')
  expect(store().selectedGlyphId).toBe('B')
  expect(index).toBe(0)
})

it('shows a glyph whose old name was taken back in between', async () => {
  store().renameGlyph('A', 'C')
  store().setEditorTextState('BA', ['B', 'C'], 2, 1)
  store().setWorkspaceView('editor')
  await go(-1)
  useStore.temporal.getState().undo()
  store().setSelectedGlyphId('B')
  await go(1)
  expect(shown()).toEqual(['A', 'A'])
})

it('shows what is left of a line', async () => {
  store().setEditorTextState('BA', ['B', 'A'], 2, 1)
  store().setWorkspaceView('editor')
  await go(-1)
  store().deleteGlyphs(['A'])
  store().setSelectedGlyphId(null)
  await go(1)
  expect(store().workspaceView).toBe('editor')
  expect(shown()).toEqual(['B', 'B'])
})

it('shows one glyph in a project that was closed and opened again', async () => {
  await openAndGoBack()
  store().closeProjectState()
  store().loadProjectState('back', 'Back', {
    glyphOrder: ['A', 'B'],
    glyphs: { A: glyph('A'), B: glyph('B') },
  })
  store().setSelectedGlyphId('B')
  await go(1)
  expect(shown()).toEqual(['A', 'A'])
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
