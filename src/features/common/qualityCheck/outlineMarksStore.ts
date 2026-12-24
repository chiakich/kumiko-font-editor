import { create } from 'zustand'

export interface OpenedMark {
  glyphId: string
  faultId: string
  // From a list the canvas has to show the place first.
  from: 'canvas' | 'list'
}

export const useOutlineMarksStore = create<{
  opened: OpenedMark | null
  // While a tool draws, its contour is open because it is not finished.
  isDrawing: boolean
}>(() => ({
  opened: null,
  isDrawing: false,
}))

export const openMark = (opened: OpenedMark | null) => {
  if (opened !== useOutlineMarksStore.getState().opened) {
    useOutlineMarksStore.setState({ opened })
  }
}
