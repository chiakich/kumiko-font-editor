import { getDrawing, removeDrawnPoint } from '@/features/editor/strokes/drawing'
import { listSelectedStrokes } from '@/features/editor/strokes/selectedStrokes'
import {
  finishDrawing,
  setActiveStrokePoint,
  useStrokeState,
} from '@/features/editor/strokes/strokeState'
import type { StrokeNode } from '@/domain'
import {
  listSegments,
  moveLinePoint,
  removeLinePoint,
} from '@/lib/strokes/strokeLine'
import { useStore } from '@/store'

const NUDGES: Record<string, [x: number, y: number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
}

const isRemovalKey = (key: string) => key === 'Backspace' || key === 'Delete'

// Without its handles the line is straight there.
const removeNode = (line: StrokeNode[], index: number) => {
  if (line[index]!.kind === 'oncurve') return removeLinePoint(line, index)
  const { from, to } = listSegments(line).find(
    (segment) => segment.from < index && index < segment.to
  )!
  return [...line.slice(0, from + 1), ...line.slice(to)]
}

const getActivePoint = (glyphId: string) => {
  const { fontData, selectedNodeIds } = useStore.getState()
  const { activePoint } = useStrokeState.getState()
  const glyph = fontData?.glyphs[glyphId]
  if (!glyph || !activePoint) return null
  const [selected, ...others] = listSelectedStrokes(glyph, selectedNodeIds)
  return selected?.pathId === activePoint.pathId &&
    others.length === 0 &&
    selected.stroke.line.length === activePoint.count
    ? { ...selected, index: activePoint.index }
    : null
}

// False when no point of a centre line is active.
export const removeActivePoint = (glyphId: string) => {
  const active = getActivePoint(glyphId)
  if (!active) return false
  const { pathId, stroke, index } = active
  const line = removeNode(stroke.line, index)
  setActiveStrokePoint(null)
  if (!line) return false
  useStore
    .getState()
    .updateStrokes(glyphId, [{ pathId, stroke: { ...stroke, line } }])
  return true
}

const handlePointKey = (event: KeyboardEvent, glyphId: string) => {
  if (isRemovalKey(event.key)) return removeActivePoint(glyphId)
  const active = getActivePoint(glyphId)
  if (!active) return false
  if (event.key === 'Escape') {
    setActiveStrokePoint(null)
    return true
  }
  const { pathId, stroke, index } = active
  const nudge = NUDGES[event.key]
  if (!nudge) return false
  const step = event.shiftKey ? 10 : 1
  const { x, y } = stroke.line[index]!
  const line = moveLinePoint(stroke.line, index, {
    x: x + nudge[0] * step,
    y: y + nudge[1] * step,
  })
  useStore
    .getState()
    .updateStrokes(glyphId, [{ pathId, stroke: { ...stroke, line } }])
  return true
}

const handleDrawingKey = ({ key }: KeyboardEvent) => {
  if (!getDrawing()) return false
  if (key === 'Enter' || key === 'Escape') {
    finishDrawing()
    return true
  }
  return isRemovalKey(key) && removeDrawnPoint()
}

// True when the key was meant for a centre line.
export const handleStrokeKey = (
  event: KeyboardEvent,
  glyphId: string | null,
  toolId: string
) => {
  if (!glyphId || event.metaKey || event.ctrlKey) return false
  if (toolId === 'stroke') return handleDrawingKey(event)
  return toolId === 'pointer' && handlePointKey(event, glyphId)
}
