import type { ToolId } from '@/features/editor/canvas/workspace/types'
import {
  useStrokeState,
  type PenMode,
} from '@/features/editor/strokes/strokeState'

export const isPenMode = (toolId: ToolId): toolId is PenMode =>
  toolId === 'pen' || toolId === 'stroke'

// The key of the pen goes to and fro between its two ways of drawing.
export const getNextPenTool = (activeToolId: ToolId): PenMode => {
  if (activeToolId === 'pen') return 'stroke'
  if (activeToolId === 'stroke') return 'pen'
  return useStrokeState.getState().penMode
}
