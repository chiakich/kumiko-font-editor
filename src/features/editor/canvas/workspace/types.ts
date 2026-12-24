export type ToolId =
  | 'pointer'
  | 'pen'
  | 'stroke'
  | 'brush'
  | 'shape-rect'
  | 'shape-ellipse'
  | 'knife'
  | 'ruler'
  | 'hand'
  | 'text'
  // Only while the drawing to trace is adjusted; it has no button.
  | 'tracing'

export const AVAILABLE_TOOLS = [
  { id: 'pointer', shortcut: 'V', status: 'ready' },
  { id: 'pen', shortcut: 'P', status: 'ready' },
  { id: 'brush', shortcut: 'B', status: 'ready' },
  { id: 'shape-rect', shortcut: 'R', status: 'ready' },
  { id: 'shape-ellipse', shortcut: 'O', status: 'ready' },
  { id: 'knife', shortcut: 'K', status: 'ready' },
  { id: 'ruler', shortcut: 'M', status: 'ready' },
  { id: 'text', shortcut: 'T', status: 'ready' },
  { id: 'hand', shortcut: 'H', status: 'ready' },
] as const
