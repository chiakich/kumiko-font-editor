// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { useCanvasKeyboardShortcuts } from '@/features/editor/canvas/hooks/useCanvasKeyboardShortcuts'
import type { ToolId } from '@/features/editor/canvas/workspace/types'

const actions = {
  deleteSelectedNodes: vi.fn(),
  getPreviousPenSelection: () => null,
  onCopySelection: vi.fn(),
  onCutSelection: vi.fn(),
  onPasteSelection: vi.fn(),
  onRedo: vi.fn(),
  onSelectTool: vi.fn(),
  onSwitchTool: vi.fn(),
  onUndo: vi.fn(),
  setSelectedNodeIds: vi.fn(),
  setSelectedSegment: vi.fn(),
  updateNodePositions: vi.fn(),
}

function Canvas({
  toolId = 'pointer',
  isCovered = false,
  isBehindDialog = false,
}: {
  toolId?: ToolId
  isCovered?: boolean
  isBehindDialog?: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const temporaryToolRef = useRef<ToolId | null>(null)
  useCanvasKeyboardShortcuts({
    ...actions,
    activeEditorGlyphId: 'A',
    activeToolId: toolId,
    canEdit: true,
    canvasRef,
    fontData: null,
    selectedLayerId: null,
    selectedNodeIds: ['p:n'],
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

it('stops to pan when another window gets the focus', () => {
  render(<Canvas toolId="pen" />)
  press(' ')
  fireEvent.blur(window)
  expect(actions.onSwitchTool).toHaveBeenLastCalledWith('pen')
  fireEvent.keyUp(document.body, { key: ' ' })
  expect(actions.onSwitchTool).toHaveBeenCalledTimes(2)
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
