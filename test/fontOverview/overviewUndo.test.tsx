// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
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
const press = (isRedo = false) =>
  fireEvent.keyDown(window, { key: 'z', metaKey: true, shiftKey: isRedo })
const firstNode = () =>
  store().fontData!.glyphs.A!.layers!.m!.paths[0]!.nodes[0]!.id

afterEach(() => {
  cleanup()
  store().closeProjectState()
  vi.restoreAllMocks()
})

it('names a step of the editor before undoing it, and keeps the list right', async () => {
  await i18n.changeLanguage('zh-TW')
  const say = vi.spyOn(toaster, 'create')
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
