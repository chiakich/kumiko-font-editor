// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toaster } from '@/components/ui/toaster'
import type { FontData } from '@/domain'
import { useHistoryShortcuts } from '@/features/fontOverview/hooks/useHistoryShortcuts'
import i18n from '@/i18n'
import { useStore } from '@/store'
import { makeBox, makeMaster } from '../editor/shapeCanvas'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

const store = () => useStore.getState()
const Overview = () => {
  useHistoryShortcuts()
  return null
}
const press = (isRedo = false, { repeat = false, after = 1000 } = {}) => {
  const key = { key: 'z', metaKey: true, shiftKey: isRedo, repeat }
  vi.advanceTimersByTime(after)
  fireEvent.keyDown(window, key)
}
const hold = () => {
  press(false, { after: 400 })
  for (let count = 0; count < 30; count += 1) {
    press(false, { repeat: true, after: 30 })
  }
}
const firstNode = () =>
  store().fontData!.glyphs.A!.layers!.m!.paths[0]!.nodes[0]!.id

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  await i18n.changeLanguage('zh-TW')
  store().loadProjectState('p', 'P', {
    glyphOrder: ['A', 'B'],
    glyphs: Object.fromEntries(
      ['A', 'B'].map((id) => [
        id,
        {
          id,
          name: id,
          activeLayerId: 'm',
          layerOrder: ['m'],
          layers: { m: makeMaster('m', [makeBox('p', [0, 0, 100, 100])]) },
        },
      ])
    ),
  } as unknown as FontData)
  store().setWorkspaceView('editor')
  store().setEditorTextState('A', ['A'], 1, 0)
  useStore.temporal.getState().clear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  store().closeProjectState()
  vi.restoreAllMocks()
})

it('names a step of the editor before undoing it, and keeps the list right', () => {
  const say = vi.spyOn(toaster, 'create')
  store().reversePaths('A', ['p'])
  store().setWorkspaceView('overview')
  store().setSelectedGlyphId('B')
  render(<Overview />)
  const before = firstNode()

  press()
  expect(firstNode()).toBe(before)
  expect(say).toHaveBeenCalledTimes(1)
  expect(say.mock.calls[0]![0].title).toBe('上一步改的是「A」')
  press()
  expect(firstNode()).not.toBe(before)
  expect(say).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: '已復原「A」' })
  )
  const listed = store().filteredGlyphList.find(({ id }) => id === 'A')
  expect(listed).toBe(store().fontData!.glyphs.A)

  // It was just undone here.
  press(true)
  expect(firstNode()).toBe(before)
})

it('stops at a named step while the key is held', () => {
  const steps = () => useStore.temporal.getState().pastStates.length
  const say = vi.spyOn(toaster, 'create')
  for (let count = 0; count < 3; count += 1) store().reversePaths('A', ['p'])
  store().setEditorTextState('B', ['B'], 1, 0)
  render(<Overview />)
  hold()
  expect(steps()).toBe(3)
  expect(store().editorGlyphIds).toEqual(['A'])
  // Pressed anew it is taken, and held it goes on where one can see it.
  hold()
  expect(steps()).toBe(0)

  act(() => store().setWorkspaceView('overview'))
  store().addGlyphs(
    ['C', 'D', 'E', 'F'].map((id) => ({ id, name: id, unicode: null }))
  )
  store().reversePaths('B', ['p'])
  say.mockClear()
  hold()
  expect(steps()).toBe(1)
  expect(store().fontData!.glyphs.C).toBeDefined()
  expect(say.mock.calls.map(([{ title }]) => title)).toEqual([
    '已復原「B」',
    '上一步新增了「C」「D」「E」等 4 個字',
  ])
  hold()
  expect(steps()).toBe(0)
})
