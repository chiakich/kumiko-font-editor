// @vitest-environment happy-dom
import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'
import { UnfinishedNotice } from '@/features/common/unfinished/UnfinishedNotice'
import { useUnfinishedStore } from '@/features/common/unfinished/unfinishedStore'
import { GlyphHeader } from '@/features/editor/windows/GlyphHeader'
import { ReadOnlyNote } from '@/features/editor/windows/ReadOnlyNote'
import { fontOf, glyphOf, rect, water } from '@/lib/components/testParts'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const store = () => useStore.getState()
const glyph = () => store().fontData!.glyphs.湖!

function Page() {
  const shown = useStore((state) => state.fontData!.glyphs.湖!)
  return (
    <>
      <UnfinishedNotice glyphIds={['湖']} />
      <ReadOnlyNote glyph={shown} />
    </>
  )
}

function Header() {
  const shown = useStore((state) => state.fontData!.glyphs.湖!)
  return <GlyphHeader glyph={shown} onColorChange={() => {}} />
}

const open = (page = <Page />, paths = [water]) => {
  const font = fontOf([glyphOf('湖', { light: paths })], ['light', 'bold'])
  const axis = { name: 'Weight', tag: 'wght' }
  store().loadProjectState('p', 'P', {
    ...font,
    axes: { axes: [{ ...axis, minValue: 0, defaultValue: 0, maxValue: 100 }] },
    sources: {
      light: { id: 'light', name: 'light', location: { Weight: 0 } },
      bold: { id: 'bold', name: 'bold', location: { Weight: 100 } },
    },
  })
  store().setWorkspaceView('editor')
  store().setActiveMasterId('light')
  useStore.temporal.getState().clear()
  useUnfinishedStore.setState({
    projectId: 'p',
    glyphs: {
      湖: {
        begun: { bold: 'glyph' },
        lacks: [{ layerId: 'bold', masterId: 'bold', parts: [] }],
      },
    },
  })
  renderWithProviders(page)
}

afterEach(() => {
  store().closeProjectState()
  useUnfinishedStore.setState({ projectId: null, glyphs: {} })
})

it('leads to a master that can be drawn in, in one step', async () => {
  open()
  await userEvent.click(screen.getByRole('button', { name: '複製過來改' }))
  expect(store().activeMasterId).toBe('bold')
  expect(glyph().activeLayerId).toBe('bold')
  expect(glyph().layers!.bold!.paths).toEqual([water])
  expect(useStore.temporal.getState().pastStates).toHaveLength(1)
  act(() => useStore.temporal.getState().undo())
  expect(glyph().layers).not.toHaveProperty('bold')
  // It can be copied again from where the undo left it.
  expect(screen.getAllByRole('button', { name: '複製過來改' })).toHaveLength(2)
})

it('begins a master between others with the interpolated shape', async () => {
  open()
  const { fontData } = store()
  const [light, bold] = [100, 200].map((x) => rect('stem', 0, 0, x, 800))
  act(() =>
    store().loadProjectState('p', 'P', {
      ...fontData!,
      sources: {
        ...fontData!.sources,
        medium: { id: 'medium', name: 'medium', location: { Weight: 25 } },
      },
      glyphs: { 湖: glyphOf('湖', { light: [light!], bold: [bold!] }) },
    })
  )
  act(() => store().setActiveMasterId('medium'))
  const button = screen.getByRole('button', { name: '從內插的形狀改' })
  await userEvent.click(button)
  expect(glyph().activeLayerId).toBe('medium')
  expect(glyph().layers!.medium!.paths[0]!.nodes[1]!.x).toBe(125)
  // It is no copy of another master.
  expect(useUnfinishedStore.getState().glyphs.湖?.copies).toBeUndefined()
})

it('tells an axis on a master from one between them', () => {
  open()
  act(() => store().setActiveMasterId('bold'))
  expect(screen.getByText(/「bold」還沒有這個字/)).toBeVisible()
  expect(screen.queryByText(/把軸移到/)).toBeNull()
  act(() => store().setEditLocation({ Weight: 50 }))
  expect(screen.getByText(/把軸移到/)).toBeVisible()
})

it('begins a master of a character that nothing is drawn of yet', async () => {
  open(<Header />, [])
  act(() => {
    useUnfinishedStore.setState({ glyphs: {} })
    store().setActiveMasterId('bold')
  })
  await userEvent.click(screen.getByRole('button', { name: '在這裡畫' }))
  expect(glyph().activeLayerId).toBe('bold')
  expect(screen.queryByText(/還沒有這個字/)).toBeNull()
})
