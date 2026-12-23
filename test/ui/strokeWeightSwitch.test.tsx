// @vitest-environment happy-dom
import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

import { activeLayer, type PathData, type PathNode } from '@/domain'
import { CanvasResizeOptions } from '@/features/editor/resize/StrokeWeightSwitch'
import { TransformCard } from '@/features/editor/rightPanel/components/TransformCard'
import { toaster } from '@/components/ui/toaster'
import { measureStemWidths } from '@/lib/components/partScaling/stems'
import {
  getKeepsStrokeWeight,
  setKeepsStrokeWeight,
} from '@/lib/preferences/strokeWeightPreference'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const square = (id: string, from: number, to: number, isHole = false) => {
  const points = [
    [from, from],
    [to, from],
    [to, to],
    [from, to],
  ]
  return {
    id,
    closed: true,
    nodes: (isHole ? points.reverse() : points).map(
      ([x, y], index): PathNode => ({
        id: `n${index}`,
        x: x!,
        y: y!,
        kind: 'oncurve',
        segmentType: 'line',
      })
    ),
  }
}
// 口 with strokes of 60.
const PATHS: PathData[] = [
  square('outer', 100, 600),
  square('inner', 160, 540, true),
]

const useGlyph = () => useStore((state) => state.fontData!.glyphs['口']!)

function Card() {
  return (
    <TransformCard
      glyph={useGlyph()}
      selectedNodeIds={useStore((state) => state.selectedNodeIds)}
      onMoveSelection={(updates) =>
        useStore.getState().updateNodePositions('口', updates)
      }
      onPathOperation={() => undefined}
      onOutlineOffset={() => undefined}
    />
  )
}

function CanvasOptions() {
  return <CanvasResizeOptions glyph={useGlyph()} />
}

const pathsNow = () =>
  activeLayer(useStore.getState().fontData!.glyphs['口']!).paths
const select = (keys: string[]) =>
  act(() => useStore.getState().setSelectedNodeIds(keys))
const WHOLE = PATHS.flatMap(({ id, nodes }) =>
  nodes.map((node) => `${id}:${node.id}`)
)
const findSwitch = () =>
  screen.queryByRole('checkbox', { name: /保持筆畫粗細/ })

beforeEach(() => {
  setKeepsStrokeWeight(false)
  useStore.getState().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphs: {
      口: {
        id: '口',
        name: '口',
        unicodes: ['53E3'],
        activeLayerId: 'm',
        layerOrder: ['m'],
        layers: {
          m: {
            id: 'm',
            name: 'm',
            type: 'master',
            paths: structuredClone(PATHS),
            componentRefs: [],
            anchors: [],
            guidelines: [],
            metrics: { width: 1000, lsb: 0, rsb: 0 },
          },
        },
      },
    },
  })
  useStore.temporal.getState().clear()
})
afterEach(() => useStore.getState().closeProjectState())

describe('the panel', () => {
  it('scales plainly until the switch is on, in one undo step', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Card />)
    select(WHOLE)
    const enlarge = screen.getByRole('button', { name: 'Scale up X' })

    await user.click(enlarge)
    expect(measureStemWidths(pathsNow())!.x).toBe(66)
    act(() => useStore.temporal.getState().undo())
    expect(pathsNow()).toEqual(PATHS)

    await user.click(findSwitch()!)
    expect(getKeepsStrokeWeight()).toBe(true)
    await user.click(enlarge)
    expect(measureStemWidths(pathsNow())).toEqual({ x: 60, y: 60 })
    expect(pathsNow()[0]!.nodes[1]!.x - pathsNow()[0]!.nodes[0]!.x).toBe(550)
    act(() => useStore.temporal.getState().undo())
    expect(pathsNow()).toEqual(PATHS)
  })

  it('keeps the strokes for a typed width as well', async () => {
    const user = userEvent.setup()
    setKeepsStrokeWeight(true)
    renderWithProviders(<Card />)
    select(WHOLE)
    const width = screen.getAllByDisplayValue('500')[0]!
    await user.clear(width)
    await user.type(width, '300{Enter}')
    await user.tab()
    expect(measureStemWidths(pathsNow())).toEqual({ x: 60, y: 60 })
    expect(screen.getByDisplayValue('300')).toBeVisible()
  })

  it('says why part of a contour is scaled plainly', async () => {
    const user = userEvent.setup()
    setKeepsStrokeWeight(true)
    renderWithProviders(<Card />)
    select(['outer:n0', 'outer:n1'])
    expect(screen.getByRole('status')).toHaveTextContent('選取整個輪廓才有作用')
    await user.click(screen.getByRole('button', { name: 'Scale up X' }))
    expect(pathsNow()[0]!.nodes.map(({ x }) => x)).toEqual([75, 625, 600, 100])
  })

  it('says when the strokes did not fit', async () => {
    const create = vi.spyOn(toaster, 'create').mockReturnValue('id')
    const user = userEvent.setup()
    setKeepsStrokeWeight(true)
    renderWithProviders(<Card />)
    select(WHOLE)
    const width = screen.getAllByDisplayValue('500')[0]!
    await user.clear(width)
    await user.type(width, '50{Enter}')
    await user.tab()
    expect(create.mock.calls[0]![0].title).toBe(
      '空間放不下原本的筆畫，已改用一般縮放'
    )
    create.mockRestore()
  })
})

describe('the option on the canvas', () => {
  it('shows up with a whole contour, and tells why it cannot help', async () => {
    const user = userEvent.setup()
    renderWithProviders(<CanvasOptions />)
    expect(findSwitch()).toBeNull()
    select(['outer:n0', 'outer:n1'])
    expect(findSwitch()).toBeNull()
    // A frame around a part easily catches points of its neighbour.
    select([...WHOLE.filter((key) => key.startsWith('outer')), 'inner:n0'])
    expect(findSwitch()).toBeVisible()

    select(WHOLE)
    await user.click(findSwitch()!)
    expect(screen.queryByRole('status')).toBeNull()
    select(['outer:n0', 'outer:n1'])
    expect(screen.getByRole('status')).toHaveTextContent('選取整個輪廓才有作用')

    act(() =>
      useStore.setState((state) => {
        activeLayer(state.fontData!.glyphs['口']!).paths[0]!.closed = false
      })
    )
    expect(screen.getByRole('status')).toHaveTextContent('開放路徑')
  })
})
