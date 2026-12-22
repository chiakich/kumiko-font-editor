import { useEffect } from 'react'
import { applyProjectBroadcast } from '@/features/common/projectUpdates/projectBroadcastUpdates'
import { subscribeToProjectBroadcasts } from '@/lib/project/projectBroadcast'
import { useStore } from '@/store'

export function useProjectBroadcastSync() {
  useEffect(() => {
    let queue = Promise.resolve()
    return subscribeToProjectBroadcasts((message) => {
      queue = queue
        .then(() => applyProjectBroadcast(message))
        .catch((error) => {
          console.warn('Loading changes from another window failed.', error)
          useStore
            .getState()
            .setPersistenceStatus(
              'error',
              error instanceof Error ? error.message : String(error)
            )
        })
    })
  }, [])
}
