import { useStore } from '@/store'
import { useEffect, useRef, type RefObject } from 'react'
import {
  isControlInput,
  shouldIgnoreGlobalShortcut,
} from '@/features/common/keyboardShortcutTargets'
import { stepComparison } from '@/features/editor/compare/compareStore'
import { handleBrushKey } from '@/features/editor/strokes/brushNib'
import { getNextPenTool } from '@/features/editor/strokes/penMode'
import { readBlockSelection } from '@/features/common/transform/utils/contourBlocks'
import { getLockedPathIds } from '@/features/editor/locks/contourLocks'
import { handleStrokeKey } from '@/features/editor/strokes/strokeKeys'
import { getGlyphLayer, isOffCurveNode, type FontData } from '@/domain'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import type { GlyphLayerData, PathData } from '@/domain'
import {
  waitForPaste,
  type PastedContent,
} from '@/features/editor/tracingImage/incomingPictures'
import { handleTracingKey } from '@/features/editor/tracingImage/tracingKeys'

interface UseCanvasKeyboardShortcutsOptions {
  activeEditorGlyphId: string | null
  activeToolId: ToolId
  canEdit: boolean
  canvasRef: RefObject<HTMLCanvasElement | null>
  deleteSelectedNodes: (glyphId: string, nodeIds: string[]) => void
  deleteSelectedNodesPlainly: (glyphId: string, nodeIds: string[]) => void
  fontData: FontData | null
  getPreviousPenSelection: () => string | null
  isCommentInFrontRef?: RefObject<boolean>
  onCloseMenu?: () => void
  onCopySelection: () => Promise<void>
  onCutSelection: () => Promise<void>
  onFit?: () => void
  onLockKey?: (event: KeyboardEvent) => boolean
  onPasteSelection: (pasted: Promise<PastedContent | null>) => Promise<void>
  onRedo: () => void
  onSelectTool: (toolId: ToolId) => void
  onSwitchTool: (toolId: ToolId) => void
  onUndo: () => void
  onZoom?: (direction: 1 | -1) => void
  selectedNodeIds: string[]
  setSelectedNodeIds: (ids: string[]) => void
  setSelectedSegment: (segment: null) => void
  temporaryToolRef: RefObject<ToolId | null>
  updateNodePositions: (
    glyphId: string,
    updates: Array<{
      pathId: string
      nodeId: string
      newPos: { x: number; y: number }
    }>
  ) => void
}

const getSelectedNodeMoveKeys = (
  activeLayer: GlyphLayerData,
  selectedNodeIds: string[],
  lockedPathIds: ReadonlySet<string>
) => {
  const { blocks } = readBlockSelection(
    activeLayer.paths,
    selectedNodeIds,
    lockedPathIds
  )
  const moveKeys = new Set([
    ...selectedNodeIds,
    ...blocks.flatMap(({ paths }) =>
      paths.flatMap(({ id, nodes }) => nodes.map((node) => `${id}:${node.id}`))
    ),
  ])

  for (const selectedNodeId of selectedNodeIds) {
    const [pathId, nodeId] = selectedNodeId.split(':')
    const path = activeLayer.paths.find((candidate) => candidate.id === pathId)
    if (!path) {
      continue
    }

    const nodeIndex = path.nodes.findIndex(
      (candidate) => candidate.id === nodeId
    )
    const node = path.nodes[nodeIndex]
    if (!node || isOffCurveNode(node)) {
      continue
    }

    for (const handleIndex of getAttachedHandleIndices(path, nodeIndex)) {
      const handle = path.nodes[handleIndex]
      if (handle) {
        moveKeys.add(`${path.id}:${handle.id}`)
      }
    }
  }

  return [...moveKeys]
}

const getAttachedHandleIndices = (path: PathData, nodeIndex: number) => {
  const indices: number[] = []
  const addIfHandle = (index: number | null) => {
    if (index === null) {
      return
    }
    const node = path.nodes[index]
    if (node && isOffCurveNode(node)) {
      indices.push(index)
    }
  }

  addIfHandle(getAdjacentNodeIndex(path, nodeIndex, -1))
  addIfHandle(getAdjacentNodeIndex(path, nodeIndex, 1))
  return indices
}

const getAdjacentNodeIndex = (
  path: PathData,
  nodeIndex: number,
  direction: -1 | 1
) => {
  const candidateIndex = nodeIndex + direction
  if (candidateIndex >= 0 && candidateIndex < path.nodes.length) {
    return candidateIndex
  }

  return path.closed
    ? (candidateIndex + path.nodes.length) % path.nodes.length
    : null
}

// A shorter press is a tap, which keeps the tool.
const HOLD_MS = 300

// A slider keeps the focus after a drag, so only its own keys are left to it.
const SLIDER_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
])

const NUDGES: Record<string, [dx: number, dy: number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
}

// The browser keeps the same keys with the command key.
const ZOOMS: Record<string, 1 | -1> = { '+': 1, '=': 1, '-': -1, _: -1 }

const nudgeGuideline = (glyphId: string, event: KeyboardEvent) => {
  const step = event.shiftKey ? 10 : 1
  const [dx, dy] = NUDGES[event.key]!
  return useStore
    .getState()
    .nudgeSelectedGuideline(glyphId, dx * step, dy * step)
}

const EDITING_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Backspace',
  'Delete',
])

const isInSlider = (target: EventTarget | null) =>
  target instanceof Element && Boolean(target.closest('[role="slider"]'))

const isKeyOfControl = ({ key, target }: KeyboardEvent) =>
  isControlInput(target)
    ? key === ' ' ||
      (['radio', 'range'].includes(target.type) && SLIDER_KEYS.has(key))
    : SLIDER_KEYS.has(key) && isInSlider(target)

export function useCanvasKeyboardShortcuts({
  activeEditorGlyphId,
  activeToolId,
  canEdit,
  canvasRef,
  deleteSelectedNodes,
  deleteSelectedNodesPlainly,
  fontData,
  getPreviousPenSelection,
  isCommentInFrontRef,
  onCloseMenu,
  onCopySelection,
  onCutSelection,
  onFit,
  onLockKey,
  onPasteSelection,
  onRedo,
  onSelectTool,
  onSwitchTool,
  onUndo,
  onZoom,
  selectedNodeIds,
  setSelectedNodeIds,
  setSelectedSegment,
  temporaryToolRef,
  updateNodePositions,
}: UseCanvasKeyboardShortcutsOptions) {
  const heldKeyRef = useRef<{
    key: string
    code: string
    time: number
  } | null>(null)

  useEffect(() => {
    // A press on the canvas does not move the focus by itself.
    const handlePointerDown = (event: PointerEvent) => {
      const focused = document.activeElement
      if (
        event.target === canvasRef.current &&
        focused instanceof HTMLElement &&
        // The text tool types into it.
        !focused.dataset.kumikoHiddenTextInput
      ) {
        focused.blur()
      }
    }
    window.addEventListener('pointerdown', handlePointerDown, true)
    return () =>
      window.removeEventListener('pointerdown', handlePointerDown, true)
  }, [canvasRef])

  useEffect(() => {
    const activeGlyph =
      activeEditorGlyphId && fontData
        ? fontData.glyphs[activeEditorGlyphId]
        : null
    const activeLayer = activeGlyph ? getGlyphLayer(activeGlyph, null) : null

    const selectAllGlyphNodes = () => {
      if (!canEdit || activeToolId === 'text' || !activeLayer) {
        return
      }

      const allNodeIds = activeLayer.paths.flatMap((path) =>
        path.nodes.map((node) => `${path.id}:${node.id}`)
      )
      setSelectedSegment(null)
      setSelectedNodeIds(allNodeIds)
    }

    const nudgeSelectedNodes = (dx: number, dy: number) => {
      if (!canEdit || activeToolId === 'text') {
        return
      }
      if (
        !activeEditorGlyphId ||
        !activeLayer ||
        selectedNodeIds.length === 0
      ) {
        return
      }

      const nodeIdsToMove = getSelectedNodeMoveKeys(
        activeLayer,
        selectedNodeIds,
        getLockedPathIds(activeGlyph)
      )
      const updates = nodeIdsToMove.flatMap((selectedNodeId) => {
        const [pathId, nodeId] = selectedNodeId.split(':')
        const path = activeLayer.paths.find(
          (candidate) => candidate.id === pathId
        )
        const node = path?.nodes.find((candidate) => candidate.id === nodeId)
        if (!path || !node) {
          return []
        }

        return [
          {
            pathId,
            nodeId,
            newPos: {
              x: node.x + dx,
              y: node.y + dy,
            },
          },
        ]
      })

      if (updates.length > 0) {
        updateNodePositions(activeEditorGlyphId, updates)
      }
    }

    const selectToolByKey = (event: KeyboardEvent, toolId: ToolId) => {
      event.preventDefault()
      onSelectTool(toolId)
    }

    const holdTool = (event: KeyboardEvent, toolId: ToolId) => {
      if (temporaryToolRef.current) return
      temporaryToolRef.current = activeToolId
      heldKeyRef.current = {
        key: event.key.toLowerCase(),
        code: event.code,
        time: event.timeStamp,
      }
      onSwitchTool(toolId)
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (onCloseMenu && event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onCloseMenu()
        return
      }
      if (
        shouldIgnoreGlobalShortcut(event.target, {
          ignoreKumikoHiddenTextInput: activeToolId !== 'text',
        }) ||
        isKeyOfControl(event) ||
        // Focus can fall back to the page while a dialog is open.
        canvasRef.current?.closest('[aria-hidden="true"]')
      ) {
        return
      }

      if (handleTracingKey(event)) {
        return
      }

      const isCommand = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()
      if (isCommand && (key === 'z' || key === 'y')) {
        event.preventDefault()
        if (key === 'y' || event.shiftKey) {
          onRedo()
        } else {
          onUndo()
        }
        return
      }
      // On narrow screens a side pane can cover the canvas.
      if (canvasRef.current?.closest('[inert]')) {
        return
      }

      if (event.key === ' ') {
        event.preventDefault()
        event.stopPropagation()
      }
      if (
        isCommentInFrontRef?.current &&
        !isCommand &&
        EDITING_KEYS.has(event.key)
      ) {
        // The arrows may still scroll it.
        if (!(event.key in NUDGES)) event.preventDefault()
        return
      }
      // The hand tool hides the nodes these keys would change.
      if (
        temporaryToolRef.current &&
        (isCommand ? 'acvx'.includes(key) : EDITING_KEYS.has(event.key))
      ) {
        event.preventDefault()
        return
      }

      if (
        canEdit &&
        !temporaryToolRef.current &&
        (handleStrokeKey(event, activeEditorGlyphId, activeToolId) ||
          handleBrushKey(event, activeEditorGlyphId, activeToolId))
      ) {
        event.preventDefault()
        event.stopPropagation()
        return
      }

      if (isCommand) {
        if (event.key === 'c' || event.key === 'C') {
          event.preventDefault()
          void onCopySelection()
        } else if (canEdit && (event.key === 'x' || event.key === 'X')) {
          event.preventDefault()
          void onCutSelection()
        } else if (canEdit && (event.key === 'v' || event.key === 'V')) {
          void onPasteSelection(waitForPaste())
        } else if (canEdit && (event.key === 'a' || event.key === 'A')) {
          event.preventDefault()
          event.stopPropagation()
          selectAllGlyphNodes()
        }
      } else if (
        canEdit &&
        (event.key === 'Backspace' || event.key === 'Delete') &&
        activeEditorGlyphId &&
        selectedNodeIds.length > 0
      ) {
        event.preventDefault()
        const nextPenSelection = getPreviousPenSelection()
        const remove = event.altKey
          ? deleteSelectedNodesPlainly
          : deleteSelectedNodes
        remove(activeEditorGlyphId, selectedNodeIds)
        if (nextPenSelection) {
          setSelectedNodeIds([nextPenSelection])
        }
      } else if (
        canEdit &&
        (event.key === 'Backspace' || event.key === 'Delete') &&
        activeEditorGlyphId &&
        activeToolId === 'pointer' &&
        useStore.getState().deleteSelectedGuideline(activeEditorGlyphId)
      ) {
        event.preventDefault()
      } else if (!temporaryToolRef.current && onLockKey?.(event)) {
        event.preventDefault()
      } else if (event.key === 'v' || event.key === 'V') {
        selectToolByKey(event, 'pointer')
      } else if (event.key === 'p' || event.key === 'P') {
        selectToolByKey(event, getNextPenTool(activeToolId))
      } else if (event.key === 'b' || event.key === 'B') {
        selectToolByKey(event, 'brush')
      } else if (event.key === 'r' || event.key === 'R') {
        selectToolByKey(event, 'shape-rect')
      } else if (event.key === 'o' || event.key === 'O') {
        selectToolByKey(event, 'shape-ellipse')
      } else if (event.key === 'k' || event.key === 'K') {
        selectToolByKey(event, 'knife')
      } else if (event.key === 'm' || event.key === 'M') {
        event.preventDefault()
        if (!event.repeat && activeToolId !== 'ruler') {
          holdTool(event, 'ruler')
        }
      } else if (event.key === 'h' || event.key === 'H') {
        selectToolByKey(event, 'hand')
      } else if (event.key === 't' || event.key === 'T') {
        selectToolByKey(event, 'text')
      } else if (event.key === 'c' || event.key === 'C') {
        event.preventDefault()
        stepComparison(event.shiftKey ? -1 : 1)
      } else if (activeToolId !== 'text' && event.key in ZOOMS) {
        event.preventDefault()
        onZoom?.(ZOOMS[event.key]!)
      } else if (
        activeToolId !== 'text' &&
        (event.key === '0' || (event.shiftKey && event.code === 'Digit1'))
      ) {
        event.preventDefault()
        onFit?.()
      } else if (selectedNodeIds.length > 0 && event.key in NUDGES) {
        event.preventDefault()
        event.stopPropagation()
        const step = event.shiftKey ? 10 : 1
        const [dx, dy] = NUDGES[event.key]!
        nudgeSelectedNodes(dx * step, dy * step)
      } else if (
        canEdit &&
        event.key in NUDGES &&
        activeEditorGlyphId &&
        activeToolId === 'pointer' &&
        nudgeGuideline(activeEditorGlyphId, event)
      ) {
        event.preventDefault()
        event.stopPropagation()
      } else if (event.key === ' ' && !event.repeat) {
        event.preventDefault()
        holdTool(event, 'hand')
      }
    }

    const leaveTemporaryTool = () => {
      const previousTool = temporaryToolRef.current
      if (previousTool) {
        temporaryToolRef.current = null
        onSwitchTool(previousTool)
      }
    }

    const handleKeyUp = (event: KeyboardEvent) => {
      const held = heldKeyRef.current
      if (!held || !temporaryToolRef.current) return
      // With Alt or another input method the same key gives another character.
      const isKey = held.code
        ? event.code === held.code
        : event.key.toLowerCase() === held.key
      // On a Mac no other key gets its key up while Cmd is down.
      if (!isKey && !(event.key === 'Meta' && held.key === 'm')) return

      event.preventDefault()
      event.stopPropagation()
      if (isKey && held.key === 'm' && event.timeStamp - held.time < HOLD_MS) {
        onSelectTool('ruler')
      } else {
        leaveTemporaryTool()
      }
    }

    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('keyup', handleKeyUp, true)
    // Another window gets the key up then.
    window.addEventListener('blur', leaveTemporaryTool)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('keyup', handleKeyUp, true)
      window.removeEventListener('blur', leaveTemporaryTool)
    }
  }, [
    activeEditorGlyphId,
    activeToolId,
    canEdit,
    canvasRef,
    deleteSelectedNodes,
    deleteSelectedNodesPlainly,
    fontData,
    getPreviousPenSelection,
    isCommentInFrontRef,
    onCloseMenu,
    onCopySelection,
    onCutSelection,
    onFit,
    onLockKey,
    onPasteSelection,
    onRedo,
    onSelectTool,
    onSwitchTool,
    onUndo,
    onZoom,
    selectedNodeIds,
    setSelectedNodeIds,
    setSelectedSegment,
    temporaryToolRef,
    updateNodePositions,
  ])
}
