// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { FontData, GlyphLayerData, PathData } from '@/domain'
import { Toaster } from '@/components/ui/toaster'
import { MastersAlikeSwitch } from '@/features/editor/masters/MastersAlikeSwitch'
import { MasterEditNote } from '@/features/editor/masters/MasterEditNote'
import { InterpolationDiagnosticsCard } from '@/features/editor/rightPanel/components/InterpolationDiagnosticsCard'
import { checkGlyphInterpolationCompatibility } from '@/font/glyphCompatibility'
import { makePath, on } from '@/lib/curves/testOutlines'
import {
  getKeepsMastersAlike,
  setKeepsMastersAlike,
} from '@/lib/preferences/mastersAlikePreference'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const box = (y: number, height: number) =>
  makePath([on(0, y), on(500, y), on(500, y + height), on(0, y + height)])

const makeLayer = (
  id: string,
  name: string,
  paths: PathData[]
): GlyphLayerData => ({
  id,
  name,
  type: 'master',
  associatedMasterId: id,
  paths,
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 500, lsb: 0, rsb: 0 },
})

const load = (light: PathData[], bold: PathData[], hasAxes = true) =>
  useStore.getState().loadProjectState('project-a', 'Project A', {
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: 'light',
        layerOrder: ['light', 'bold'],
        layers: {
          light: makeLayer('light', 'Light', light),
          bold: makeLayer('bold', 'Bold', bold),
        },
      },
    },
    axes: hasAxes
      ? {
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
      : undefined,
    sources: {
      light: { id: 'light', name: 'Light', location: { Weight: 100 } },
      bold: { id: 'bold', name: 'Bold', location: { Weight: 900 } },
    },
  } as unknown as FontData)

const glyph = () => useStore.getState().fontData!.glyphs.A!
const pathsOf = (id: string) => glyph().layers![id]!.paths
const button = (name: string) => screen.getByRole('button', { name })

const Card = () => {
  const current = useStore((state) => state.fontData?.glyphs.A)
  if (!current) return null
  const { issues } = checkGlyphInterpolationCompatibility(
    ['light', 'bold'].map((id) => current.layers![id])
  )
  return (
    <InterpolationDiagnosticsCard
      glyph={current}
      diagnostics={
        issues.length > 0
          ? {
              canInterpolate: false,
              isFallback: false,
              baseLayerName: null,
              issues,
              modelErrors: [],
            }
          : null
      }
    />
  )
}

const renderNote = () =>
  renderWithProviders(
    <>
      <MasterEditNote />
      <Toaster />
    </>
  )

beforeEach(() => setKeepsMastersAlike(true))
afterEach(() => {
  cleanup()
  useStore.getState().closeProjectState()
})

it('tells of the other master, and takes it back there on request', async () => {
  load([box(0, 40)], [box(0, 90)])
  renderNote()
  const { id, nodes } = pathsOf('light')[0]!
  act(() =>
    useStore.getState().deleteSelectedNodes('A', [`${id}:${nodes[1]!.id}`])
  )
  expect(await screen.findByText('Bold 也一起改了')).toBeInTheDocument()
  expect(pathsOf('bold')[0]!.nodes).toHaveLength(3)
  fireEvent.click(button('只改這裡'))
  expect(pathsOf('bold')[0]!.nodes).toHaveLength(4)
  expect(pathsOf('light')[0]!.nodes).toHaveLength(3)
  await waitFor(() =>
    expect(screen.queryByText('Bold 也一起改了')).not.toBeInTheDocument()
  )
})

it('drops the note after an undo', async () => {
  load([box(0, 40)], [box(0, 90)])
  useStore.temporal.getState().clear()
  renderNote()
  const { id } = pathsOf('light')[0]!
  act(() => useStore.getState().reversePaths('A', [id]))
  expect(await screen.findByText('Bold 也一起改了')).toBeInTheDocument()
  act(() => useStore.temporal.getState().undo())
  await waitFor(() =>
    expect(screen.queryByText('Bold 也一起改了')).not.toBeInTheDocument()
  )
})

const deletePoint = (at: number) => {
  const { id, nodes } = pathsOf('light')[0]!
  act(() =>
    useStore.getState().deleteSelectedNodes('A', [`${id}:${nodes[at]!.id}`])
  )
}

it('takes back all edits that one note stands for', async () => {
  load([box(0, 40)], [box(0, 90)])
  renderNote()
  const before = pathsOf('bold')
  deletePoint(1)
  await screen.findByText('Bold 也一起改了')
  deletePoint(1)
  expect(pathsOf('bold')[0]!.nodes).toHaveLength(2)
  fireEvent.click(await screen.findByRole('button', { name: '只改這裡' }))
  expect(pathsOf('bold')).toEqual(before)
})

it('drops the note when another master or glyph is shown', async () => {
  for (const leave of [
    () => useStore.getState().setActiveMasterId('bold'),
    () => useStore.getState().setSelectedGlyphId(null),
  ]) {
    load([box(0, 40)], [box(0, 90)])
    act(() => {
      useStore.getState().setSelectedGlyphId('A')
      useStore.getState().setActiveMasterId('light')
    })
    const { unmount } = renderNote()
    deletePoint(1)
    await screen.findByText('Bold 也一起改了')
    act(leave)
    expect(useStore.getState().masterEdit).toBeNull()
    await waitFor(() =>
      expect(screen.queryByText('Bold 也一起改了')).not.toBeInTheDocument()
    )
    unmount()
  }
})

it('names a master that did not follow, once', async () => {
  load([box(0, 40), box(600, 40)], [box(580, 90), box(0, 90)])
  renderNote()
  deletePoint(1)
  expect(await screen.findByText('Bold 沒有跟著改')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '只改這裡' })).toBeNull()
  act(() => useStore.getState().forgetMasterEdit())
  await waitFor(() =>
    expect(screen.queryByText('Bold 沒有跟著改')).not.toBeInTheDocument()
  )
  deletePoint(1)
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
})

it('says nothing of a master that was unlike before', () => {
  load([box(0, 40)], [box(0, 90), box(200, 90)])
  renderNote()
  deletePoint(1)
  expect(pathsOf('light')[0]!.nodes).toHaveLength(3)
  expect(useStore.getState().masterEdit!.missedIds).toEqual([])
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
})

it('says where edits do not follow, though it cannot help', () => {
  const thin = [on(80, 0), on(880, 0), on(880, 800), on(80, 800)]
  const inside = [on(120, 40), on(120, 760), on(840, 760), on(840, 40)]
  const small = [on(220, 140), on(220, 660), on(740, 660), on(740, 140)]
  const heavy = [on(0, -80), on(960, -80), on(960, 880), on(0, 880)]
  load([makePath(thin), makePath(inside)], [makePath(small), makePath(heavy)])
  renderWithProviders(<Card />)
  expect(screen.getByText(/Bold 的點可能沒有對上/)).toBeInTheDocument()
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
})

it('says what differs, puts it right, and goes away', async () => {
  load(
    [box(0, 40), box(300, 40)],
    [
      box(0, 90),
      makePath(
        box(290, 90)
          .nodes.slice(1)
          .concat([on(0, 335), on(0, 290)])
      ),
    ]
  )
  renderWithProviders(
    <>
      <Card />
      <Toaster />
    </>
  )
  expect(
    screen.getByText('Bold 的第 2 個輪廓有 5 個點，Light 有 4 個')
  ).toBeInTheDocument()
  expect(screen.getByText('Light：補上 1 個節點')).toBeInTheDocument()
  fireEvent.click(button('對好主板'))
  expect(await screen.findByText(/^已對好/)).toBeInTheDocument()
  expect(screen.queryByText('內插檢查')).not.toBeInTheDocument()
})

it('points out what interpolates but crosses over', () => {
  load([box(0, 40), box(600, 40)], [box(580, 90), box(0, 90)])
  renderWithProviders(<Card />)
  expect(screen.getByText('Bold：輪廓順序')).toBeInTheDocument()
  const bottom = pathsOf('bold')[1]
  fireEvent.click(button('對好主板'))
  expect(pathsOf('bold')[0]).toBe(bottom)
})

it('copies a contour drawn in one master only', () => {
  load([box(0, 40), box(600, 40)], [box(0, 90)])
  renderWithProviders(<Card />)
  expect(screen.getByText('Bold：加上 1 個輪廓')).toBeInTheDocument()
  fireEvent.click(button('複製缺少的輪廓'))
  expect(pathsOf('bold')).toHaveLength(2)
})

it('offers no repair where it would have to guess', () => {
  load([box(0, 40)], [makePath([on(0, 0), on(500, 0), on(250, 400)])])
  renderWithProviders(<Card />)
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
  expect(screen.getByText(/^無法確定哪些點互相對應/)).toBeInTheDocument()
})

it('is a switch for fonts with masters only', async () => {
  load([box(0, 40)], [box(0, 90)], false)
  const layers = Object.values(glyph().layers!)
  const { unmount } = renderWithProviders(
    <MastersAlikeSwitch layers={layers} />
  )
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  unmount()
  act(() => load([box(0, 40)], [box(0, 90)]))
  renderWithProviders(<MastersAlikeSwitch layers={layers} />)
  fireEvent.click(
    screen.getByRole('checkbox', { name: '加減節點時一起改其他主板' })
  )
  await waitFor(() => expect(getKeepsMastersAlike()).toBe(false))
})
