// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

import { activeLayer, type PathData, type PathNode } from '@/domain'
import { CanvasResizeOptions } from '@/features/editor/resize/StrokeWeightSwitch'
import { toggleRow } from '@/features/editor/windows/windowStore'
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
    <>
      <CanvasOptions />
      <TransformCard
        glyph={useGlyph()}
        selectedNodeIds={useStore((state) => state.selectedNodeIds)}
        onMoveSelection={(updates) =>
          useStore.getState().updateNodePositions('口', updates)
        }
        onPathOperation={() => undefined}
        onOutlineOffset={() => undefined}
      />
    </>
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
afterEach(() => {
  cleanup()
  useStore.getState().closeProjectState()
})

describe('the numbers of the selection', () => {
  beforeEach(() => toggleRow('turn', true))

  it('scales plainly until the switch is on, in one undo step', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Card />)
    select(WHOLE)
    const enlarge = screen.getByRole('button', { name: '放寬' })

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

  it('moves the handles of a contour whose points are selected', () => {
    const leaf = (state: ReturnType<typeof useStore.getState>) =>
      activeLayer(state.fontData!.glyphs['口']!).paths[0]!
    useStore.setState((state) => {
      leaf(state).nodes = (
        [
          [0, 0, 'line'],
          [50, -80],
          [250, -40],
          [300, 0, 'cubic'],
          [300, 200, 'line'],
        ] as const
      ).map(([x, y, segmentType], index) =>
        segmentType
          ? { id: `n${index}`, x, y, kind: 'oncurve', segmentType }
          : { id: `n${index}`, x, y, kind: 'offcurve' }
      )
    })
    const before = structuredClone(leaf(useStore.getState()).nodes)
    renderWithProviders(<Card />)
    select(['outer:n0', 'outer:n3', 'outer:n4'])
    const expectMoved = (move: (x: number, y: number) => number[]) => {
      expect(
        leaf(useStore.getState()).nodes.map(({ x, y }) => [x + 0, y + 0])
      ).toEqual(
        before.map(({ x, y }) =>
          move(x, y).map((value) => Math.round(value) + 0)
        )
      )
      act(() => useStore.temporal.getState().undo())
      expect(leaf(useStore.getState()).nodes).toEqual(before)
    }
    // Looking buttons up by role and name takes seconds on a busy machine.
    const press = (name: string) =>
      fireEvent.click(
        [...document.querySelectorAll('button')].find(
          (button) =>
            (button.getAttribute('aria-label') ?? button.textContent) === name
        )!
      )

    // The box of the points is 300 by 200, and its middle is at 150, 100.
    press('左右')
    expectMoved((x, y) => [300 - x, y])
    press('順時針轉 90 度')
    expectMoved((x, y) => [150 + (y - 100), 100 - (x - 150)])
    press('往右傾斜')
    expectMoved((x, y) => [x + Math.tan(Math.PI / 18) * (y - 100), y])
    const left = screen.getAllByDisplayValue('0')[0]!
    fireEvent.focus(left)
    fireEvent.change(left, { target: { value: '20' } })
    fireEvent.blur(left)
    expectMoved((x, y) => [x + 20, y])
  })

  it('gives the keyboard back after a click, not after a key', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Card />)
    select(WHOLE)
    await user.click(findSwitch()!)
    expect(getKeepsStrokeWeight()).toBe(true)
    await vi.waitFor(() => expect(document.activeElement).toBe(document.body))

    findSwitch()!.focus()
    await user.keyboard(' ')
    expect(getKeepsStrokeWeight()).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(document.activeElement).toBe(findSwitch())
  })

  it('says why part of a contour is scaled plainly', async () => {
    const user = userEvent.setup()
    setKeepsStrokeWeight(true)
    renderWithProviders(<Card />)
    select(['outer:n0', 'outer:n1'])
    expect(screen.getByRole('status')).toHaveTextContent('選取整個輪廓才有作用')
    await user.click(screen.getByRole('button', { name: '放寬' }))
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
