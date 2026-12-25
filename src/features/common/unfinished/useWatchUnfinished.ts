import { useEffect } from 'react'
import { watchUnfinished } from '@/features/common/unfinished/watchUnfinished'

export const useWatchUnfinished = () => {
  useEffect(() => watchUnfinished(), [])
}
