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

beforeEach(() => setKeepsMastersAlike(true))
afterEach(() => {
  cleanup()
  useStore.getState().closeProjectState()
})

it('tells of the other master, and takes it back there on request', async () => {
  load([box(0, 40)], [box(0, 90)])
  renderWithProviders(
    <>
      <MasterEditNote />
      <Toaster />
    </>
  )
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
  renderWithProviders(
    <>
      <MasterEditNote />
      <Toaster />
    </>
  )
  const { id } = pathsOf('light')[0]!
  act(() => useStore.getState().reversePaths('A', [id]))
  expect(await screen.findByText('Bold 也一起改了')).toBeInTheDocument()
  act(() => useStore.temporal.getState().undo())
  await waitFor(() =>
    expect(screen.queryByText('Bold 也一起改了')).not.toBeInTheDocument()
  )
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
