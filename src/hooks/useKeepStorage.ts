import { useEffect } from 'react'
import { keepStorage } from '@/lib/project/storagePersistence'
import { useStore } from '@/store'

export function useKeepStorage() {
  const hasProject = useStore((state) => state.projectId !== null)
  const hasEdits = useStore((state) => state.hasLocalChanges)

  useEffect(() => {
    if (hasProject) void keepStorage(hasEdits)
  }, [hasProject, hasEdits])
}
