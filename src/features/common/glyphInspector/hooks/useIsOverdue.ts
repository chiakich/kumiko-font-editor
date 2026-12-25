import { useEffect, useState } from 'react'

export const useIsOverdue = (isWaiting: boolean, delayMs: number) => {
  const [isOverdue, setIsOverdue] = useState(false)
  useEffect(() => {
    if (!isWaiting) return
    const timer = setTimeout(() => setIsOverdue(true), delayMs)
    return () => {
      clearTimeout(timer)
      setIsOverdue(false)
    }
  }, [isWaiting, delayMs])
  return isWaiting && isOverdue
}
