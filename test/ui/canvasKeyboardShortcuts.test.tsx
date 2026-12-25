// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { useCanvasKeyboardShortcuts } from '@/features/editor/canvas/hooks/useCanvasKeyboardShortcuts'
import { useCompareStore } from '@/features/editor/compare/compareStore'
import { getBrushWeight } from '@/features/editor/strokes/drawing'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import type { FontData } from '@/domain'
import { useStore } from '@/store'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import { findPath, loadGlyph, makeBox, makeMaster } from '../editor/shapeCanvas'

const actions = {
  deleteSelectedNodes: vi.fn(),
  deleteSelectedNodesPlainly: vi.fn(),
  getPreviousPenSelection: () => null,
  onCopySelection: vi.fn(),
  onCutSelection: vi.fn(),
  onPasteSelection: vi.fn(),
  onRedo: vi.fn(),
  onSelectTool: vi.fn(),
  onSwitchTool: vi.fn(),
  onUndo: vi.fn(),
  onFit: vi.fn(),
  onZoom: vi.fn(),
  setSelectedNodeIds: vi.fn(),
  setSelectedSegment: vi.fn(),
  updateNodePositions: vi.fn(),
}

function Canvas({
  toolId = 'pointer',
  isCovered = false,
  isBehindDialog = false,
  fontData = null,
  nodeIds = ['p:n'],
}: {
  toolId?: ToolId
  isCovered?: boolean
  isBehindDialog?: boolean
  fontData?: FontData | null
  nodeIds?: string[]
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const temporaryToolRef = useRef<ToolId | null>(null)
  useCanvasKeyboardShortcuts({
    ...actions,
    activeEditorGlyphId: 'A',
    activeToolId: toolId,
    canEdit: true,
    canvasRef,
    fontData,
    selectedLayerId: null,
    selectedNodeIds: nodeIds,
    temporaryToolRef,
  })
  return (
    <>
      <div inert={isCovered} aria-hidden={isBehindDialog || undefined}>
        <canvas ref={canvasRef} />
        <textarea data-kumiko-hidden-text-input="true" />
      </div>
      <div role="dialog">
        <button>OK</button>
      </div>
      <div role="menu" tabIndex={0} />
      <div role="slider" aria-valuenow={1} tabIndex={0} />
      <input type="checkbox" />
      <input type="radio" />
      <input type="text" />
      <input aria-label="value" />
    </>
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
const query = (selector: string) => document.querySelector(selector)!
// fireEvent returns false when the default action was prevented.
const press = (key: string, target: Element = document.body, init = {}) =>
  fireEvent.keyDown(target, { key, ...init })

it('deletes the selected nodes and pans while space is held', () => {
  render(<Canvas />)
  press('Backspace')
  expect(actions.deleteSelectedNodes).toHaveBeenCalledWith('A', ['p:n'])
  expect(press(' ')).toBe(false)
  expect(actions.onSwitchTool).toHaveBeenLastCalledWith('hand')
  fireEvent.keyUp(document.body, { key: ' ' })
  expect(actions.onSwitchTool).toHaveBeenLastCalledWith('pointer')
  expect(actions.onSelectTool).not.toHaveBeenCalled()
})

it('deletes without keeping the shape while Alt is held', () => {
  render(<Canvas />)
  press('Delete', document.body, { altKey: true })
  expect(actions.deleteSelectedNodesPlainly).toHaveBeenCalledWith('A', ['p:n'])
  expect(actions.deleteSelectedNodes).not.toHaveBeenCalled()
})

it('stops to pan when another window gets the focus', () => {
  render(<Canvas toolId="pen" />)
  press(' ')
  fireEvent.blur(window)
  expect(actions.onSwitchTool).toHaveBeenLastCalledWith('pen')
  fireEvent.keyUp(document.body, { key: ' ' })
  expect(actions.onSwitchTool).toHaveBeenCalledTimes(2)
})

it('measures while M is held and keeps the ruler after a tap', () => {
  const now = vi.spyOn(Event.prototype, 'timeStamp', 'get')
  const { rerender } = render(<Canvas toolId="stroke" />)
  const pressAt = (time: number) => {
    now.mockReturnValue(time)
    press('m', document.body, { code: 'KeyM' })
    expect(actions.onSwitchTool).toHaveBeenLastCalledWith('ruler')
    rerender(<Canvas toolId="ruler" />)
  }
  const releaseAt = (time: number, key = 'm', code = 'KeyM') => {
    now.mockReturnValue(time)
    fireEvent.keyUp(document.body, { key, code })
  }
  pressAt(1000)
  press('m', document.body, { repeat: true })
  releaseAt(1500)
  expect(actions.onSwitchTool).toHaveBeenLastCalledWith('stroke')
  expect(actions.onSwitchTool).toHaveBeenCalledTimes(2)
  expect(actions.onSelectTool).not.toHaveBeenCalled()

  rerender(<Canvas toolId="pen" />)
  pressAt(2000)
  // On a Mac the M that goes up while Cmd is down is never told.
  releaseAt(2100, 'Meta', 'MetaLeft')
  expect(actions.onSwitchTool).toHaveBeenLastCalledWith('pen')

  rerender(<Canvas toolId="brush" />)
  pressAt(2500)
  releaseAt(2900, 'Alt', 'AltLeft')
  expect(actions.onSwitchTool).toHaveBeenLastCalledWith('ruler')
  // What M types on a Mac while Alt is down.
  releaseAt(2950, 'µ')
  expect(actions.onSwitchTool).toHaveBeenLastCalledWith('brush')

  rerender(<Canvas toolId="pen" />)
  pressAt(3000)
  releaseAt(3100)
  expect(actions.onSelectTool).toHaveBeenCalledExactlyOnceWith('ruler')
  now.mockRestore()
})

it('only undoes and redoes while a side pane covers the canvas', () => {
  render(<Canvas isCovered />)
  for (const key of ['Backspace', 'ArrowLeft', 'v', ' ']) {
    expect(press(key)).toBe(true)
  }
  press('x', document.body, { metaKey: true })
  expect(actions.deleteSelectedNodes).not.toHaveBeenCalled()
  expect(actions.onCutSelection).not.toHaveBeenCalled()
  expect(actions.onSelectTool).not.toHaveBeenCalled()

  press('z', document.body, { metaKey: true })
  press('Z', document.body, { metaKey: true, shiftKey: true })
  expect(actions.onUndo).toHaveBeenCalledTimes(1)
  expect(actions.onRedo).toHaveBeenCalledTimes(1)
})

it('leaves the keyboard to dialogs and menus', () => {
  render(<Canvas />)
  expect(press(' ', query('[role=dialog] button'))).toBe(true)
  expect(press('ArrowDown', query('[role=menu]'))).toBe(true)
  expect(press('v', query('[role=menu]'))).toBe(true)
  expect(actions.onSelectTool).not.toHaveBeenCalled()
})

it('leaves only the arrow keys to a slider', () => {
  render(<Canvas />)
  const slider = query('[role=slider]')
  expect(press('ArrowLeft', slider)).toBe(true)
  press('z', slider, { metaKey: true })
  press('Backspace', slider)
  press('v', slider)
  expect(actions.onUndo).toHaveBeenCalledTimes(1)
  expect(actions.deleteSelectedNodes).toHaveBeenCalledTimes(1)
  expect(actions.onSelectTool).toHaveBeenLastCalledWith('pointer')
  press(' ', slider)
  expect(actions.onSwitchTool).toHaveBeenLastCalledWith('hand')
  ;(slider as HTMLElement).focus()
  fireEvent.pointerDown(query('canvas'))
  expect(document.activeElement).toBe(document.body)
})

it('keeps working while a switch has the focus, except for its own key', () => {
  render(<Canvas />)
  const box = query('[type=checkbox]') as HTMLElement
  press('z', box, { metaKey: true })
  press('Backspace', box)
  expect(press('ArrowLeft', box)).toBe(false)
  expect(actions.onUndo).toHaveBeenCalledTimes(1)
  expect(actions.deleteSelectedNodes).toHaveBeenCalledTimes(1)
  expect(press(' ', box)).toBe(true)
  expect(press('ArrowLeft', query('[type=radio]'))).toBe(true)
  expect(actions.onSwitchTool).not.toHaveBeenCalled()

  box.focus()
  fireEvent.pointerDown(query('canvas'))
  expect(document.activeElement).toBe(document.body)
  expect(press(' ')).toBe(false)
  expect(actions.onSwitchTool).toHaveBeenLastCalledWith('hand')

  press('Backspace', query('[type=text]'))
  expect(actions.deleteSelectedNodes).toHaveBeenCalledTimes(1)
})

it('does nothing behind a dialog that lost the focus', () => {
  render(<Canvas isBehindDialog />)
  press('Backspace')
  press('z', document.body, { metaKey: true })
  expect(actions.deleteSelectedNodes).not.toHaveBeenCalled()
  expect(actions.onUndo).not.toHaveBeenCalled()
})

it('lets the text tool type a space', () => {
  render(<Canvas toolId="text" />)
  expect(press(' ', query('textarea'))).toBe(true)
})

it('zooms by key, but not in the middle of typing', () => {
  const { rerender } = render(<Canvas toolId="text" />)
  const field = query('textarea')
  for (const key of ['+', '-', '0']) expect(press(key, field)).toBe(true)
  expect(actions.onZoom).not.toHaveBeenCalled()
  expect(actions.onFit).not.toHaveBeenCalled()
  rerender(<Canvas />)
  for (const key of ['+', '-', '0']) press(key)
  expect(actions.onZoom).toHaveBeenCalledTimes(2)
  expect(actions.onFit).toHaveBeenCalledOnce()
})

it('moves selected nodes by one unit, or ten with Shift', () => {
  const nodes = [{ id: 'n', x: 5, y: 7, kind: 'oncurve' }]
  const layer = { id: 'L', paths: [{ id: 'p', closed: true, nodes }] }
  const glyph = { id: 'A', activeLayerId: 'L', layers: { L: layer } }
  render(<Canvas fontData={{ glyphs: { A: glyph } } as unknown as FontData} />)
  const moveTo = (x: number, y: number) =>
    expect(actions.updateNodePositions).toHaveBeenLastCalledWith('A', [
      { pathId: 'p', nodeId: 'n', newPos: { x, y } },
    ])
  press('ArrowRight')
  moveTo(6, 7)
  press('ArrowDown', document.body, { shiftKey: true })
  moveTo(5, -3)
})

it('takes the focus out of a field when the canvas is pressed', () => {
  render(<Canvas />)
  const field = query('[aria-label="value"]') as HTMLInputElement
  field.focus()
  fireEvent.pointerDown(field)
  expect(document.activeElement).toBe(field)
  const order: string[] = []
  field.addEventListener('blur', () => order.push('blur'))
  query('canvas').addEventListener('pointerdown', () => order.push('drag'))
  fireEvent.pointerDown(query('canvas'))
  expect(order).toEqual(['blur', 'drag'])
  // Text is typed into a hidden field.
  const hidden = query('textarea') as HTMLTextAreaElement
  hidden.focus()
  fireEvent.pointerDown(query('canvas'))
  expect(document.activeElement).toBe(hidden)
})

it('moves the selected guide with the arrow keys', () => {
  const nudge = vi.fn(() => true)
  const original = useStore.getState().nudgeSelectedGuideline
  useStore.setState({ nudgeSelectedGuideline: nudge })
  render(<Canvas nodeIds={[]} />)
  expect(press('ArrowUp')).toBe(false)
  press('ArrowLeft', document.body, { shiftKey: true })
  expect(nudge.mock.calls).toEqual([
    ['A', 0, 1],
    ['A', -10, 0],
  ])
  cleanup()
  render(<Canvas nodeIds={[]} toolId="hand" />)
  press('ArrowUp')
  expect(nudge).toHaveBeenCalledTimes(2)
  useStore.setState({ nudgeSelectedGuideline: original })
})

it('goes to and fro between the two ways of the pen with its key', () => {
  useStrokeState.setState({ penMode: 'stroke' })
  const { rerender } = render(<Canvas />)
  press('p')
  expect(actions.onSelectTool).toHaveBeenLastCalledWith('stroke')
  rerender(<Canvas toolId="stroke" />)
  press('p')
  expect(actions.onSelectTool).toHaveBeenLastCalledWith('pen')
  rerender(<Canvas toolId="pen" />)
  press('p')
  expect(actions.onSelectTool).toHaveBeenLastCalledWith('stroke')
  useStrokeState.setState({ penMode: 'pen' })
})

it('moves the counter along when the whole outline is selected', () => {
  loadGlyph([
    makeMaster('light', [
      makeBox('outer', [0, 0, 300, 300]),
      makeBox('hole', [100, 100, 200, 200], true),
    ]),
  ])
  const { fontData } = useStore.getState()
  const keys = findPath('outer').nodes.map(({ id }) => `outer:${id}`)
  const movedPaths = () =>
    actions.updateNodePositions.mock.lastCall![1].map(
      ({ pathId }: { pathId: string }) => pathId
    )
  render(<Canvas fontData={fontData} nodeIds={keys} />)
  press('ArrowLeft')
  expect(new Set(movedPaths())).toEqual(new Set(['outer', 'hole']))
  cleanup()
  render(<Canvas fontData={fontData} nodeIds={keys.slice(1)} />)
  press('ArrowLeft')
  expect(new Set(movedPaths())).toEqual(new Set(['outer']))
  useStore.getState().closeProjectState()
})

it('starts comparing and steps with C, but still copies with Cmd+C', () => {
  useCompareStore.setState({
    isOpen: true,
    glyphId: 'B',
    offered: {
      glyphId: 'A',
      component: null,
      previewId: null,
      glyphIds: ['B', 'C'],
    },
  })
  const glyph = (id: string) => [id, { id, name: id, unicodes: [] }]
  useStore.setState({
    selectedGlyphId: 'A',
    editorGlyphIds: [],
    fontData: { glyphs: Object.fromEntries(['A', 'B', 'C'].map(glyph)) },
  } as never)
  render(<Canvas />)
  const shown = () => useCompareStore.getState().glyphId
  press('c', document.body, { metaKey: true })
  expect(actions.onCopySelection).toHaveBeenCalledTimes(1)
  press('c', query('input[type=text]'))
  expect(shown()).toBe('B')
  press('c')
  expect(shown()).toBe('C')
  press('C', document.body, { shiftKey: true })
  expect(shown()).toBe('B')
  press('Escape')
  press('Delete')
  expect(useCompareStore.getState()).toMatchObject({
    isOpen: true,
    glyphId: 'B',
  })
  useCompareStore.setState({ isOpen: false, glyphId: null, offered: null })
  useStore.setState({ fontData: null, selectedGlyphId: null })
})

it('changes the size of the brush with the brackets, and only its', () => {
  const weigh = (weight: { x: number; y: number } | null) =>
    useStrokeState.setState(({ next }) => ({ next: { ...next, weight } }))
  weigh(null)
  const usual = getBrushWeight('A')
  const { rerender } = render(<Canvas toolId="brush" />)
  expect(press(']')).toBe(false)
  const thicker = getBrushWeight('A')
  expect(thicker.x).toBeGreaterThan(usual.x)
  // What another input method makes of the same key.
  press('「', document.body, { code: 'BracketLeft' })
  expect(getBrushWeight('A')).toEqual(usual)
  press('[')
  expect(getBrushWeight('A').x).toBeLessThan(usual.x)
  weigh(null)
  // The browser goes back with it.
  expect(press('[', document.body, { metaKey: true })).toBe(true)
  press(']', query('input[type=text]'))
  rerender(<Canvas toolId="stroke" />)
  press(']')
  expect(getBrushWeight('A')).toEqual(usual)
})
