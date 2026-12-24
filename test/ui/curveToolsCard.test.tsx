// @vitest-environment happy-dom
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { activeLayer, type GlyphData } from '@/domain'
import { Toaster } from '@/components/ui/toaster'
import { CurveToolsCard } from '@/features/common/curves/CurveToolsCard'
import { curve, makePath, off, on } from '@/lib/curves/testOutlines'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const makeGlyph = (id: string): GlyphData => ({
  id,
  name: id,
  paths: [makePath([on(0, 0), off(0, 200), off(300, 200), curve(300, 0)])],
  components: [],
  componentRefs: [],
  metrics: { width: 400, lsb: 0, rsb: 0 },
})

const nodeCount = (id: string) => {
  const { layers } = useStore.getState().fontData!.glyphs[id]!
  return Object.values(layers!)[0]!.paths[0]!.nodes.length
}
const button = (name: string) => screen.getByRole('button', { name })
const nothing = { nodeIds: [], segment: null }

beforeEach(() => {
  useStore.getState().loadProjectState('project-a', 'Project A', {
    glyphs: { A: makeGlyph('A'), B: makeGlyph('B') },
  })
})
afterEach(() => {
  act(() => useStore.getState().closeProjectState())
})

it('does not offer to look for something when all is locked', () => {
  const { paths } = activeLayer(useStore.getState().fontData!.glyphs.A!)
  const lockedPathIds = new Set(paths.map(({ id }) => id))
  renderWithProviders(
    <CurveToolsCard
      glyphIds={['A']}
      selection={{ ...nothing, lockedPathIds }}
    />
  )
  expect(button('加極值點')).toBeDisabled()
  expect(button('清理節點')).toBeDisabled()
})

it('tells what it changed, and when there is nothing to change', async () => {
  renderWithProviders(
    <>
      <CurveToolsCard glyphIds={['A']} selection={nothing} />
      <Toaster />
    </>
  )
  expect(button('平衡把手')).toBeDisabled()
  fireEvent.click(button('加極值點'))
  expect(await screen.findByText('加了 1 個極值點')).toBeInTheDocument()
  expect(nodeCount('A')).toBe(7)
  await waitFor(() => expect(button('加極值點')).toBeEnabled())
  fireEvent.click(button('加極值點'))
  expect(await screen.findByText('不需要加極值點')).toBeInTheDocument()
  expect(nodeCount('A')).toBe(7)
})

it('loads the glyphs before it changes all of them', async () => {
  const onLoadGlyphs = vi.fn(() => {
    expect(nodeCount('A')).toBe(4)
    return Promise.resolve()
  })
  renderWithProviders(
    <CurveToolsCard glyphIds={['A', 'B']} onLoadGlyphs={onLoadGlyphs} />
  )
  expect(screen.queryByRole('button', { name: '平衡把手' })).toBeNull()
  fireEvent.click(button('加極值點'))
  await waitFor(() => expect(nodeCount('B')).toBe(7))
  expect(nodeCount('A')).toBe(7)
  expect(onLoadGlyphs).toHaveBeenCalledWith(['A', 'B'])
})

it('is off where the glyph cannot be edited', () => {
  renderWithProviders(
    <CurveToolsCard glyphIds={['A']} selection={nothing} isReadOnly />
  )
  expect(button('加極值點')).toBeDisabled()
  expect(button('清理節點')).toBeDisabled()
})

it('is busy before the work starts and drops clicks made during it', async () => {
  const { editCurves } = useStore.getState()
  const work = vi.fn((...args: Parameters<typeof editCurves>) => {
    expect(button('清理節點')).toBeDisabled()
    // The browser hands over such a click when the work is done.
    setTimeout(() => fireEvent.click(button('清理節點')), 0)
    return editCurves(...args)
  })
  useStore.setState({ editCurves: work })
  try {
    renderWithProviders(<CurveToolsCard glyphIds={['A', 'B']} />)
    const extremes = button('加極值點')
    fireEvent.click(extremes)
    fireEvent.click(extremes)
    expect(work).not.toHaveBeenCalled()
    await waitFor(() => expect(work).toHaveBeenCalled())
    await waitFor(() => expect(button('加極值點')).toBeEnabled())
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(work).toHaveBeenCalledTimes(1)
  } finally {
    act(() => useStore.setState({ editCurves }))
  }
})
