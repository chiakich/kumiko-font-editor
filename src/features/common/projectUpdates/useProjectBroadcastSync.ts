import { useEffect } from 'react'
import {
  applyProjectBroadcast,
  reportSaveConflict,
} from '@/features/common/projectUpdates/projectBroadcastUpdates'
import { subscribeToProjectBroadcasts } from '@/lib/project/projectBroadcast'

export function useProjectBroadcastSync() {
  useEffect(() => {
    let queue = Promise.resolve()
    return subscribeToProjectBroadcasts((message) => {
      queue = queue
        .then(() => applyProjectBroadcast(message))
        .catch((error) => {
          console.warn('Loading changes from another window failed.', error)
          reportSaveConflict()
        })
    })
  }, [])
}
