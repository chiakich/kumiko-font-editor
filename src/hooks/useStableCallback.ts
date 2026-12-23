import { useCallback, useLayoutEffect, useRef } from 'react'

// Keeps its identity, so that a memoized child need not render again.
export const useStableCallback = <Args extends unknown[], Result>(
  callback: (...args: Args) => Result
) => {
  const latest = useRef(callback)
  useLayoutEffect(() => {
    latest.current = callback
  })
  return useCallback((...args: Args) => latest.current(...args), [])
}
