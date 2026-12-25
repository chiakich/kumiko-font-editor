// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { act, cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

import { ChangeReceipt } from '@/features/common/glyphInspector/components/ChangeReceipt'
import { buildChangeReceipt } from '@/features/common/glyphInspector/utils/changeReceipt'
import { listDrawnCharacters } from '@/features/common/drawnCharacters'
import { UnfinishedNotice } from '@/features/common/unfinished/UnfinishedNotice'
import { useUnfinishedStore } from '@/features/common/unfinished/unfinishedStore'
import { GlyphSteps } from '@/features/editor/windows/GlyphSteps'
import { fontOf, glyphOf, hu, water } from '@/lib/components/testParts'
import type { Lack } from '@/lib/components/unfinishedLayers'
import { TODO_NODE_ID } from '@/lib/glyph/glyphOverview'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const store = () => useStore.getState()
const lack = (masterId: string | null, ...parts: string[]): Lack => ({
  layerId: masterId ?? 'light',
  masterId,
  parts,
})
const begin = (lacks: Record<string, Lack[]>) =>
  act(() =>
    useUnfinishedStore.setState({
      projectId: store().projectId,
      glyphs: Object.fromEntries(
        Object.entries(lacks).map(([id, lacks]) => [id, { begun: {}, lacks }])
      ),
    })
  )
const draw = (id: string) =>
  act(() => {
    store().replacePathsInGlyphs([
      {
        glyphId: id,
        layerId: 'light',
        expectedPaths: [],
        removedPathIds: [],
        paths: [water, hu],
      },
    ])
  })
const edited = () => store().editorGlyphIds[0]
const arrow = (name: RegExp) => screen.getByRole('button', { name })
const click = (element: HTMLElement) => userEvent.click(element)

// 渡 and 湘 are empty, 湖 is begun and 湯 is finished.
beforeEach(() => {
  const outlines = { 渡: [], 湖: [water], 湘: [], 湯: [water, hu] }
  act(() => {
    store().loadProjectState(
      'steps',
      'P',
      fontOf(
        Object.entries(outlines).map(([id, light]) =>
          glyphOf(id, { light, bold: [] })
        ),
        ['light', 'bold']
      )
    )
    store().setActiveMasterId('light')
  })
  begin({ 湖: [lack('light', '胡')] })
})
afterEach(() => {
  cleanup()
  act(() => store().closeProjectState())
})
const open = (id: string, sectionId = TODO_NODE_ID) => {
  act(() => {
    store().setOverviewSectionId(sectionId)
    store().setEditorTextState(id, [id], 1, 0)
  })
  renderWithProviders(<GlyphSteps />)
}

it('goes on to what is not finished, and comes back for the skipped', async () => {
  open('渡')
  await click(arrow(/^下一個字符 湖/))
  await click(arrow(/^下一個字符 湘/))
  draw('湘')
  // The skipped ones come after the last.
  await click(arrow(/^下一個字符 渡/))
  draw('渡')
  // The one that was just finished is still there to look at.
  await click(arrow(/^下一個字符 湖/))
  expect(arrow(/^前一個字符 渡/)).toBeEnabled()
  begin({})
  expect(arrow(/^下一個字符/)).toBeDisabled()
})

it('says that all is done, and still leads to the other lists', async () => {
  begin({})
  open('渡')
  draw('湘')
  draw('渡')
  expect(arrow(/^下一個字符/)).toBeDisabled()
  await click(screen.getByRole('button', { name: /都完成了/ }))
  await click(await screen.findByRole('menuitemradio', { name: /全部字符/ }))
  expect(store().overviewSectionId).toBe('all')
})

it('finds the way to them from any other list', async () => {
  open('湯', 'all')
  await click(screen.getByRole('button', { name: /湯/, expanded: false }))
  const item = await screen.findByRole('menuitemradio', { name: /還沒完成/ })
  expect(within(item).getByText('3')).toBeInTheDocument()
  await click(item)
  expect(store().overviewSectionId).toBe(TODO_NODE_ID)
  expect(edited()).toBe('渡')
})

it('says what is missing and asks no more once it is meant so', async () => {
  begin({ 湖: [lack('bold', '胡', '氵')], 渡: [lack('bold')] })
  renderWithProviders(<UnfinishedNotice glyphIds={['湖']} />)
  expect(screen.getByText('「bold」還缺「胡」和「氵」')).toBeInTheDocument()
  await click(screen.getByRole('button', { name: '切換過去' }))
  expect(store().activeMasterId).toBe('bold')

  act(() => store().setActiveMasterId(null))
  begin({ 湖: [lack('light', '胡'), lack('bold')] })
  expect(screen.queryByRole('button', { name: '切換過去' })).toBeNull()

  await click(screen.getByRole('button', { name: '這樣就完成了' }))
  expect(useUnfinishedStore.getState().glyphs.湖!.isFinished).toBe(true)
  await click(screen.getByRole('button', { name: '還沒完成' }))
  expect(screen.getByText(/還缺/)).toBeInTheDocument()
})

it('names it in the list of what is sent, and holds nothing back', async () => {
  begin({ 湖: [lack(null, '胡')], 湘: [lack(null, '相')] })
  const receipt = buildChangeReceipt({
    report: null,
    fontData: store().fontData,
    dirtyGlyphIds: ['湖', '湯'],
    deletedGlyphIds: ['湘'],
  })
  let filter: 'all' | 'conflict' | 'unfinished' = 'all'
  const show = () => (
    <ChangeReceipt
      receipt={receipt}
      voidedKeys={new Set()}
      onToggleVoid={() => {}}
      filter={filter}
      onFilterChange={(next) => (filter = next)}
      routeLabel=""
      draftLabel=""
      hash={null}
      hashLabel=""
      verdict=""
      stamp={null}
    />
  )
  const { unmount } = renderWithProviders(show())
  expect(screen.getAllByText('還缺「胡」')).toHaveLength(1)
  expect(screen.queryByText('還缺「相」')).toBeNull()
  await click(screen.getByRole('button', { name: '還沒畫完 1' }))
  unmount()
  renderWithProviders(show())
  expect(screen.getAllByText('湖').length).toBeGreaterThan(0)
  expect(screen.queryByText('湯')).toBeNull()
})

it('takes no parts from an unfinished character', () => {
  expect(listDrawnCharacters(store().fontData!)).toEqual(['湯'])
})
