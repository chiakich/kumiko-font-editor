// @vitest-environment happy-dom
import {
  act,
  fireEvent,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { FontData, GlyphData, PathData } from '@/domain'
import { Toaster } from '@/components/ui/toaster'
import { CurveToolsCard } from '@/features/common/curves/CurveToolsCard'
import { useSimplify } from '@/features/common/curves/simplify/useSimplify'
import { stepHistory } from '@/features/common/stepHistory'
import { flatten } from '@/lib/curves/simplify/testBlowUps'
import { makePath, off, on } from '@/lib/curves/testOutlines'
import { setKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { useStore } from '@/store'
import { useContourLocks, readLoadKey } from '@/store/contourLocks'
import { renderWithProviders } from './renderWithProviders'

const box = (id = 'p') =>
  makePath([on(0, 0), on(300, 0), on(300, 200), on(0, 200)], true, id)
const round = (id = 'p') => ({
  ...flatten(
    makePath([
      on(150, 0, 'cubic', true),
      off(232, 0),
      off(300, 68),
      on(300, 150, 'cubic', true),
      off(300, 232),
      off(232, 300),
      on(150, 300, 'cubic', true),
      off(68, 300),
      off(0, 232),
      on(0, 150, 'cubic', true),
      off(0, 68),
      off(68, 0),
    ]),
    12
  ),
  id,
})

const makeLayer = (id: string, paths: PathData[]) => ({
  id,
  name: id,
  type: 'master' as const,
  associatedMasterId: id,
  paths,
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 400, lsb: 0, rsb: 100 },
})

const makeGlyph = (id: string, layers: Record<string, PathData[]>) =>
  ({
    id,
    name: id,
    activeLayerId: 'light',
    layers: Object.fromEntries(
      Object.entries(layers).map(([key, paths]) => [key, makeLayer(key, paths)])
    ),
  }) as GlyphData

const AXES = {
  axes: [
    {
      name: 'Weight',
      tag: 'wght',
      label: '',
      minValue: 100,
      defaultValue: 100,
      maxValue: 900,
    },
  ],
}
const SOURCES = {
  light: { id: 'light', name: 'Light', location: { Weight: 100 } },
  bold: { id: 'bold', name: 'Bold', location: { Weight: 900 } },
}
let projects = 0
const open = (glyphs: Record<string, Record<string, PathData[]>>) => {
  useStore.getState().loadProjectState(`points-${(projects += 1)}`, 'A', {
    unitsPerEm: 1000,
    axes: AXES,
    sources: SOURCES,
    glyphs: Object.fromEntries(
      Object.entries(glyphs).map(([id, layers]) => [id, makeGlyph(id, layers)])
    ),
  } as unknown as FontData)
  useStore.getState().setSelectedGlyphId('A')
  useStore.temporal.getState().clear()
}

const undoSteps = () => useStore.temporal.getState().pastStates.length
const layerOf = (id: string, layer = 'light') =>
  useStore.getState().fontData!.glyphs[id]!.layers![layer]!
const countOf = (id: string, layer = 'light') =>
  layerOf(id, layer).paths[0]!.nodes.length
const preview = () => useStore.getState().outlinePreview

function Editor() {
  const nodeIds = useStore((state) => state.selectedNodeIds)
  const segment = useStore((state) => state.selectedSegment)
  return (
    <>
      <CurveToolsCard glyphIds={['A']} selection={{ nodeIds, segment }} />
      <Toaster />
    </>
  )
}

const button = (name: string) => screen.getByRole('button', { name })
const start = async () => {
  fireEvent.click(button('減少節點'))
  return screen.findByRole('slider')
}

beforeEach(() => open({ A: { light: [round()] }, B: { light: [box()] } }))
afterEach(() => {
  setKeepsMastersAlike(true)
  act(() => useStore.getState().closeProjectState())
})

it('shows fewer points first and takes them in one step', async () => {
  renderWithProviders(<Editor />)
  const many = countOf('A')
  const before = layerOf('A')
  await start()
  expect(preview()).toMatchObject({ glyphId: 'A', isBeforeShown: true })
  expect(preview()!.paths[0]!.nodes).toHaveLength(12)
  expect(screen.getByRole('status')).toHaveTextContent(`${many} → 12`)
  expect(layerOf('A')).toBe(before)
  expect(undoSteps()).toBe(0)

  fireEvent.click(button('套用'))
  expect(countOf('A')).toBe(12)
  expect(preview()).toBeNull()
  expect(undoSteps()).toBe(1)
  expect(screen.queryByRole('slider')).toBeNull()
  act(() => stepHistory('undo'))
  expect(countOf('A')).toBe(many)
})

it.each(['取消', 'Escape', 'undo', 'other glyph', 'edit'])(
  'changes nothing when it ends with %s',
  async (way) => {
    renderWithProviders(<Editor />)
    const { paths } = layerOf('A')
    await start()
    act(() => {
      if (way === '取消') fireEvent.click(button('取消'))
      if (way === 'Escape') fireEvent.keyDown(document.body, { key: 'Escape' })
      if (way === 'undo') stepHistory('undo')
      if (way === 'other glyph') useStore.getState().setOutlinePreview(null)
      if (way === 'edit') {
        useStore
          .getState()
          .applyOutlineEdits([
            { glyphId: 'A', layers: { light: { from: paths, to: [box()] } } },
          ])
      }
    })
    await waitFor(() => expect(screen.queryByRole('slider')).toBeNull())
    expect(preview()).toBeNull()
    expect(undoSteps()).toBe(way === 'edit' ? 1 : 0)
    if (way !== 'edit') expect(layerOf('A').paths).toBe(paths)
  }
)

it('follows the slider', async () => {
  renderWithProviders(<Editor />)
  const slider = await start()
  const usual = preview()
  fireEvent.keyDown(slider, { key: 'End' })
  await waitFor(() => expect(preview()).not.toBe(usual))
  const simplest = preview()!.paths[0]!.nodes.length
  expect(simplest).toBeLessThanOrEqual(12)
  fireEvent.keyDown(slider, { key: 'Enter' })
  expect(countOf('A')).toBe(simplest)
  expect(undoSteps()).toBe(1)
})

// Has fewer points the further it may move.
const wave = () =>
  makePath(
    Array.from({ length: 180 }, (_, index) => {
      const angle = (index * Math.PI) / 90
      const reach = 250 + 3 * Math.sin(angle * 9)
      return on(
        Math.round(300 + reach * Math.cos(angle)),
        Math.round(300 + reach * Math.sin(angle))
      )
    })
  )

it('takes what is shown when Enter comes right after an arrow key', async () => {
  open({ A: { light: [wave()] } })
  renderWithProviders(<Editor />)
  const slider = await start()
  const shown = preview()!.paths[0]!.nodes.length
  // No frame passes between the two.
  act(() => {
    fireEvent.keyDown(slider, { key: 'End' })
    fireEvent.keyDown(slider, { key: 'Enter' })
  })
  expect(countOf('A')).toBe(shown)
  expect(preview()).toBeNull()
  await act(() => new Promise((done) => requestAnimationFrame(done)))
  expect(preview()).toBeNull()
  expect(undoSteps()).toBe(1)
})

it('takes the last level even before the panel is drawn again', () => {
  open({ A: { light: [wave()] } })
  const { result } = renderHook(() => useSimplify('A', undefined))
  act(() => void result.current.open())
  const old = result.current
  const usual = preview()!.paths[0]!.nodes.length
  let shown = 0
  act(() => {
    old.setLevel(100)
    shown = preview()!.paths[0]!.nodes.length
    old.accept()
  })
  expect(shown).toBeLessThan(usual)
  expect(countOf('A')).toBe(shown)
  expect(preview()).toBeNull()
})

it('takes its preview away with it', async () => {
  const { unmount } = renderWithProviders(<Editor />)
  await start()
  expect(preview()).not.toBeNull()
  unmount()
  expect(preview()).toBeNull()
})

it('says that an outline has steps that are too large', async () => {
  const stairs = Array.from({ length: 24 }, (_, step) => [
    on(step * 6, step * 6),
    on(step * 6 + 6, step * 6),
  ]).flat()
  open({ A: { light: [makePath([...stairs, on(144, 200), on(0, 200)])] } })
  renderWithProviders(<Editor />)
  fireEvent.click(button('減少節點'))
  expect(await screen.findByText(/一格一格的階梯/)).toBeVisible()
  expect(preview()).toBeNull()
})

it('says so when there is nothing to gain', async () => {
  open({ A: { light: [box()] } })
  renderWithProviders(<Editor />)
  fireEvent.click(button('減少節點'))
  expect(await screen.findByText('幾乎沒有可以減少的節點')).toBeVisible()
  expect(preview()).toBeNull()
  expect(screen.queryByRole('slider')).toBeNull()
})

const wider = (path: PathData) => ({
  ...path,
  nodes: path.nodes.map((node) => ({ ...node, x: Math.round(node.x * 1.1) })),
})

it('takes the same points from the other master', async () => {
  const light = round()
  open({ A: { light: [light], bold: [wider(light)] } })
  renderWithProviders(<Editor />)
  await start()
  expect(screen.getByText(/另外 1 個主板/)).toBeVisible()
  fireEvent.click(button('套用'))
  expect(countOf('A', 'bold')).toBe(countOf('A'))
  expect(countOf('A')).toBeLessThan(20)
  expect(undoSteps()).toBe(1)
})

it('says that another master stays as it is', async () => {
  const light = round()
  open({ A: { light: [light], bold: [box()] } })
  renderWithProviders(<Editor />)
  await start()
  expect(screen.getByText(/原本就和這裡不同/)).toBeVisible()
  fireEvent.click(button('套用'))
  expect(countOf('A', 'bold')).toBe(4)
})

it('reduces many glyphs in one step and leaves locked contours', async () => {
  open({
    A: { light: [round()] },
    B: { light: [round()] },
    C: { light: [round('locked')] },
    D: { light: [box()] },
  })
  const many = countOf('C')
  useContourLocks.setState({
    loadKey: readLoadKey(useStore.getState()),
    glyphs: { C: { layers: { light: ['locked'] } } },
  } as never)
  renderWithProviders(
    <>
      <CurveToolsCard glyphIds={['A', 'B', 'C', 'D']} />
      <Toaster />
    </>
  )
  fireEvent.click(button('減少節點'))
  expect(
    await screen.findByText(`節點從 ${many * 2} 個減到 24 個`)
  ).toBeVisible()
  expect([countOf('A'), countOf('B'), countOf('C')]).toEqual([12, 12, many])
  expect(screen.getByText(/另外 1 個字能減的節點不到三成/)).toBeVisible()
  expect(undoSteps()).toBe(1)
  expect(preview()).toBeNull()
})

it('leaves glyphs alone that would lose only a few points', async () => {
  const good = makePath([
    ...Array.from({ length: 9 }, (_, step) => on(step * 60, (step % 2) * 40)),
    on(480, 300),
    on(240, 300),
    on(0, 300),
  ])
  open({ A: { light: [good] }, B: { light: [good] } })
  renderWithProviders(
    <>
      <CurveToolsCard glyphIds={['A', 'B']} />
      <Toaster />
    </>
  )
  fireEvent.click(button('減少節點'))
  expect(await screen.findByText('選取的字都沒有修改')).toBeVisible()
  expect(screen.getByText(/這 2 個字能減的節點都不到三成/)).toBeVisible()
  expect(countOf('A')).toBe(good.nodes.length)
  expect(undoSteps()).toBe(0)
})
