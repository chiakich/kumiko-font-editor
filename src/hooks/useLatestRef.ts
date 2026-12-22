import { useLayoutEffect, useRef } from 'react'

// For work that finishes after an await; empty once the component is gone.
export const useLatestRef = <T>(value: T) => {
  const ref = useRef<T | null>(value)
  useLayoutEffect(() => {
    ref.current = value
  })
  useLayoutEffect(
    () => () => {
      ref.current = null
    },
    []
  )
  return ref
}
