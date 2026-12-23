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
  { id: 'pointer', label: 'Pointer', shortcut: 'V', status: 'ready' },
  { id: 'pen', label: 'Pen', shortcut: 'P', status: 'ready' },
  { id: 'brush', label: 'Brush', shortcut: 'B', status: 'ready' },
  { id: 'shape-rect', label: 'Rectangle', shortcut: 'R', status: 'ready' },
  { id: 'shape-ellipse', label: 'Ellipse', shortcut: 'O', status: 'ready' },
  { id: 'knife', label: 'Knife', shortcut: 'K', status: 'ready' },
  { id: 'ruler', label: 'Ruler', shortcut: 'M', status: 'ready' },
  { id: 'text', label: 'Text', shortcut: 'T', status: 'ready' },
  { id: 'hand', label: 'Hand', shortcut: 'H', status: 'ready' },
] as const
