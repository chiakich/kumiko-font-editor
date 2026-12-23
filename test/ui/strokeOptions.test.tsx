// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

import { toaster } from '@/components/ui/toaster'
import {
  activeLayer,
  type FontData,
  type GlyphLayerData,
  type PathData,
} from '@/domain'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import { StrokeOptions } from '@/features/editor/strokes/StrokeOptions'
import {
  finishDrawing,
  useStrokeState,
} from '@/features/editor/strokes/strokeState'
import { useStrokeWorkspace } from '@/features/editor/strokes/useStrokeWorkspace'
import { useSelectionResize } from '@/features/editor/resize/useSelectionResize'
import { setHasDrawnStroke } from '@/lib/preferences/strokeHint'
import { setKeepsStrokeWeight } from '@/lib/preferences/strokeWeightPreference'
import { readStroke, type Stroke } from '@/lib/strokes/stroke'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const LEVEL: Stroke = {
  line: [
    { kind: 'oncurve', x: 100, y: 300 },
    { kind: 'oncurve', x: 500, y: 300 },
  ],
  weight: { x: 80, y: 60 },
  cut: 'square',
  startWeight: 100,
  endWeight: 100,
}
const CURVE: Stroke = {
  ...LEVEL,
  line: [
    { kind: 'oncurve', x: 500, y: 800 },
    { kind: 'offcurve', x: 480, y: 500 },
    { kind: 'offcurve', x: 380, y: 200 },
    { kind: 'oncurve', x: 100, y: 0 },
  ],
}

const makeLayer = (id: string): GlyphLayerData => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths: [],
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 1000, lsb: 0, rsb: 0 },
})

const store = () => useStore.getState()
const paths = () => activeLayer(store().fontData!.glyphs['A']!).paths
const strokes = () => paths().map((path) => readStroke(path))
const steps = () => useStore.temporal.getState().pastStates.length

function Workspace({ canEdit = true }: { canEdit?: boolean }) {
  const [toolId, setToolId] = useState<ToolId>('pointer')
  const glyph = useStore((state) => state.fontData!.glyphs['A']!)
  const selectedNodeIds = useStore((state) => state.selectedNodeIds)
  const { movingNodes, resizeSelection } = useSelectionResize(
    glyph,
    selectedNodeIds,
    (updates) => store().updateNodePositions('A', updates)
  )
  useStrokeWorkspace('A', toolId, useRef(null))
  return (
    <>
      <StrokeOptions
        glyph={glyph}
        canEdit={canEdit}
        toolId={toolId}
        onSelectTool={setToolId}
        onUndo={() => useStore.temporal.getState().undo()}
        onRedo={() => useStore.temporal.getState().redo()}
      />
      <button onClick={() => setToolId('stroke')}>stroke tool</button>
      <button
        onClick={() =>
          resizeSelection(
            movingNodes.map(({ pathId, nodeId, x, y }) => ({
              pathId,
              nodeId,
              newPos: { x: x * 2, y },
            }))
          )
        }
      >
        twice as wide
      </button>
    </>
  )
}

const setNumber = async (name: string, value: string) => {
  const user = userEvent.setup()
  await user.click(screen.getByLabelText(name))
  await user.keyboard(`${value}{Enter}`)
}

beforeEach(() => {
  setKeepsStrokeWeight(false)
  setHasDrawnStroke(false)
  useStrokeState.setState({ drawing: null })
  store().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: 'light',
        layerOrder: ['light', 'bold'],
        layers: { light: makeLayer('light'), bold: makeLayer('bold') },
      },
    },
  } as FontData)
  store().setSelectedGlyphId('A')
  useStore.temporal.getState().clear()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  store().closeProjectState()
})

it('stays away until a stroke is selected', () => {
  store().addStroke('A', LEVEL)
  store().setSelectedNodeIds([])
  renderWithProviders(<Workspace />)
  expect(screen.queryByRole('group')).toBeNull()
  act(() => store().setSelectedNodeIds([`${paths()[0]!.id}:x`]))
  expect(screen.queryByRole('group')).not.toBeNull()
})

it('offers nothing where the shown shape cannot be edited', () => {
  store().addStroke('A', LEVEL)
  renderWithProviders(<Workspace canEdit={false} />)
  expect(screen.queryByRole('group')).toBeNull()
})

it('shows only the weight that a level stroke has', () => {
  store().addStroke('A', LEVEL)
  renderWithProviders(<Workspace />)
  expect(screen.getByLabelText('橫畫粗細')).toHaveProperty('value', '60')
  expect(screen.queryByLabelText('直畫粗細')).toBeNull()
})

it('changes all selected strokes in one step', async () => {
  store().addStroke('A', LEVEL)
  store().addStroke('A', { ...CURVE, endWeight: 20 })
  act(() =>
    store().setSelectedNodeIds(
      paths().flatMap(({ id, nodes }) => nodes.map((n) => `${id}:${n.id}`))
    )
  )
  renderWithProviders(<Workspace />)
  // They differ there.
  expect(screen.getByLabelText('收筆處的粗細比例')).toHaveProperty('value', '')
  const before = steps()
  await setNumber('橫畫粗細', '90')
  expect(strokes().map((stroke) => stroke!.weight)).toEqual([
    { x: 80, y: 90 },
    { x: 80, y: 90 },
  ])
  expect(steps()).toBe(before + 1)
  fireEvent.click(screen.getByLabelText('圓頭'))
  expect(strokes().map((stroke) => stroke!.cut)).toEqual(['round', 'round'])
  expect(store().selectedNodeIds).toHaveLength(
    paths().reduce((sum, { nodes }) => sum + nodes.length, 0)
  )
})

it('leaves the stroke alone when nothing or nonsense was typed', async () => {
  store().addStroke('A', CURVE)
  renderWithProviders(<Workspace />)
  const before = steps()
  await setNumber('直畫粗細', 'abc')
  expect(steps()).toBe(before)
  expect(screen.getByLabelText('直畫粗細')).toHaveProperty('value', '80')
})

it('makes an ordinary outline of a stroke without changing it', () => {
  store().addStroke('A', CURVE)
  const { nodes } = paths()[0]!
  renderWithProviders(<Workspace />)
  expect(screen.queryByText('轉成一般輪廓')).toBeNull()
  fireEvent.click(screen.getByText('更多'))
  fireEvent.click(screen.getByText('轉成一般輪廓'))
  expect(paths()[0]!.stroke).toBeUndefined()
  expect(paths()[0]!.nodes).toEqual(nodes)
  expect(screen.queryByRole('group')).toBeNull()
})

it('undoes in a number field unless something was typed there', async () => {
  store().addStroke('A', CURVE)
  renderWithProviders(<Workspace />)
  const user = userEvent.setup()
  const field = screen.getByLabelText('直畫粗細')
  await user.click(field)
  await user.keyboard('{ArrowUp}{ArrowUp}')
  expect(strokes()[0]!.weight.x).toBe(82)
  await user.keyboard('{Meta>}z{/Meta}')
  expect(strokes()[0]!.weight.x).toBe(81)
  expect(field).toHaveProperty('value', '81')
  await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}')
  expect(strokes()[0]!.weight.x).toBe(82)
  await user.keyboard('5{Meta>}z{/Meta}')
  expect(strokes()[0]!.weight.x).toBe(82)
})

it('says how to draw until the first stroke is done', () => {
  renderWithProviders(<Workspace />)
  fireEvent.click(screen.getByText('stroke tool'))
  const hint = () => screen.queryByText(/拖曳寫一筆，或逐點點出中心線，按/)
  expect(hint()).not.toBeNull()
  const draw = (pathId: string | null) =>
    act(() =>
      useStrokeState.setState({
        drawing: {
          glyphId: 'A',
          layerId: 'light',
          pathId,
          start: { x: 0, y: 0 },
        },
      })
    )
  draw(null)
  act(finishDrawing)
  expect(hint()).not.toBeNull()
  draw('path')
  expect(hint()).not.toBeNull()
  fireEvent.click(screen.getByText('完成這一筆'))
  expect(hint()).toBeNull()
})

it('keeps the weight chosen before the first point', async () => {
  renderWithProviders(<Workspace />)
  fireEvent.click(screen.getByText('stroke tool'))
  await setNumber('直畫粗細', '123')
  expect(useStrokeState.getState().next.weight?.x).toBe(123)
  expect(steps()).toBe(0)
})

it.each([false, true])(
  'widens a stroke but does not thicken it, with the switch %s',
  (isOn) => {
    setKeepsStrokeWeight(isOn)
    store().addStroke('A', { ...LEVEL, line: CURVE.line })
    renderWithProviders(<Workspace />)
    const before = steps()
    fireEvent.click(screen.getByText('twice as wide'))
    expect(strokes()[0]!.weight).toEqual(LEVEL.weight)
    expect(strokes()[0]!.line[0]!.x).toBeGreaterThan(900)
    expect(steps()).toBe(before + 1)
  }
)

it('selects the whole outline that undo brings back', () => {
  const id = store().addStroke('A', LEVEL)!
  renderWithProviders(<Workspace />)
  act(() => store().updateStrokes('A', [{ pathId: id, stroke: CURVE }]))
  act(() => useStore.temporal.getState().undo())
  expect(store().selectedNodeIds).toEqual(
    paths()[0]!.nodes.map((node) => `${id}:${node.id}`)
  )
  act(() => useStore.temporal.getState().redo())
  expect(store().selectedNodeIds).toHaveLength(paths()[0]!.nodes.length)
})

it('says once that an edited outline has no weight to set any more', () => {
  const create = vi.spyOn(toaster, 'create')
  const id = store().addStroke('A', LEVEL)!
  renderWithProviders(<Workspace />)
  act(() => store().releaseStrokes('A', [id]))
  act(() => useStore.temporal.getState().undo())
  expect(create).not.toHaveBeenCalled()
  const edit = () => {
    const [node] = paths()[0]!.nodes
    act(() =>
      store().updateNodePositions('A', [
        {
          pathId: id,
          nodeId: node!.id,
          newPos: { x: node!.x - 40, y: node!.y },
        },
      ])
    )
  }
  edit()
  expect(strokes()).toEqual([null])
  expect(create).toHaveBeenCalledTimes(1)
  act(() => useStore.temporal.getState().undo())
  expect(strokes()[0]).not.toBeNull()
  edit()
  expect(create).toHaveBeenCalledTimes(1)
})

it('tells when a merge took a stroke, until an undo brings it back', async () => {
  const create = vi.spyOn(toaster, 'create')
  const dismiss = vi.spyOn(toaster, 'dismiss')
  const id = store().addStroke('A', LEVEL)!
  renderWithProviders(<Workspace />)
  for (const times of [1, 2]) {
    act(() =>
      useStore.setState((state) => {
        const layer = activeLayer(state.fontData!.glyphs['A']!)
        const [{ nodes }] = layer.paths as [PathData]
        layer.paths = [{ id: `merged${times}`, closed: true, nodes }]
      })
    )
    expect(create).toHaveBeenCalledTimes(times)
    expect(create).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: expect.stringMatching('變成一般輪廓') })
    )
    expect(dismiss).toHaveBeenCalledTimes(times - 1)
    act(() => useStore.temporal.getState().undo())
    expect(paths()[0]!.id).toBe(id)
    expect(dismiss).toHaveBeenLastCalledWith(
      create.mock.results[times - 1]!.value
    )
  }
})

it('names the masters that got a stroke and those where one was left out', async () => {
  const create = vi.spyOn(toaster, 'create')
  useStrokeState.setState({ fontWeights: {} })
  store().addStroke('A', LEVEL)
  renderWithProviders(<Workspace />)
  fireEvent.click(screen.getByText('更多'))
  const put = async () => {
    fireEvent.click(screen.getByText('放進其他主板'))
    await act(async () => {})
  }
  await put()
  expect(create).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: '已放進 bold', type: 'success' })
  )
  act(() => store().setSelectedLayerId('bold'))
  act(() => store().releaseStrokes('A', [paths()[0]!.id]))
  act(() => store().setSelectedLayerId('light'))
  act(() =>
    store().setSelectedNodeIds(
      paths().flatMap(({ id, nodes }) => nodes.map((n) => `${id}:${n.id}`))
    )
  )
  await put()
  expect(create).toHaveBeenLastCalledWith(
    expect.objectContaining({
      title: 'bold 有筆畫沒有放進去，因為那裡已經有一般輪廓',
      type: 'warning',
    })
  )
})
