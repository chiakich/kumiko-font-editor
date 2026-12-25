import { useEffect } from 'react'
import { startAutoDraftSave } from '@/hooks/startAutoDraftSave'
import { prepareDraftSaveWorker } from '@/lib/project/draftSaveWorkerClient'
import { useStore } from '@/store'

export function useAutoDraftSave() {
  const projectId = useStore((state) => state.projectId)

  useEffect(() => {
    if (projectId) {
      prepareDraftSaveWorker()
    }
  }, [projectId])

  useEffect(startAutoDraftSave, [])
}
