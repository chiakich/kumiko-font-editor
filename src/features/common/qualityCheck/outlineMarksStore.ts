import { create } from 'zustand'
import type { OutlineFaultKind } from '@/lib/qualityCheck/outlineFaults'
import { useStore } from '@/store'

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
  // What so many glyphs of the project have that it is not worth a mark.
  habits: { projectId: string | null; kinds: OutlineFaultKind[] }
}>(() => ({
  opened: null,
  isDrawing: false,
  habits: { projectId: null, kinds: [] },
}))

const NONE: OutlineFaultKind[] = []

export const rememberFaultHabits = (
  projectId: string | null,
  kinds: OutlineFaultKind[]
) => {
  const { habits } = useOutlineMarksStore.getState()
  if (habits.projectId !== projectId || habits.kinds.join() !== kinds.join()) {
    useOutlineMarksStore.setState({ habits: { projectId, kinds } })
  }
}

export const useFaultHabits = () => {
  const projectId = useStore((state) => state.projectId)
  return useOutlineMarksStore(({ habits }) =>
    habits.projectId === projectId ? habits.kinds : NONE
  )
}

export const openMark = (opened: OpenedMark | null) => {
  if (opened !== useOutlineMarksStore.getState().opened) {
    useOutlineMarksStore.setState({ opened })
  }
}
