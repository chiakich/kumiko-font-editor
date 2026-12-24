import { create } from 'zustand'

// What the canvas does for the windows and bars around it.
interface CanvasCommands {
  undo: () => void
  redo: () => void
  canStepHistory: boolean
  // Null where no comment can be added.
  toggleCommentPlacing: (() => void) | null
  isPlacingComment: boolean
}

export const useCanvasCommands = create<CanvasCommands>(() => ({
  undo: () => {},
  redo: () => {},
  canStepHistory: false,
  toggleCommentPlacing: null,
  isPlacingComment: false,
}))
