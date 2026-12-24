import { useWindowStore } from '@/features/editor/windows/windowStore'
import { useStore } from '@/store'

// Nothing is selected any more, but the tab of the selection waits a moment.
export const useIsLeaving = () => {
  const isEmpty = useStore(
    ({ selectedNodeIds, selectedSegment }) =>
      selectedNodeIds.length === 0 && !selectedSegment
  )
  return useWindowStore(({ hasSelection }) => hasSelection) && isEmpty
}
