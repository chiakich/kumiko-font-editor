import { useLayoutEffect, useRef } from 'react'

const FIRST_HEIGHT = 400
let lastHeight = FIRST_HEIGHT
// A whole character needs less room than the parts.
let lastPartsHeight = FIRST_HEIGHT

// What is still searched for takes the room that the last result had, so that
// a window does not grow step by step.
export const useSteadyHeight = (
  isBusy: boolean,
  isTypical: boolean,
  isOfParts: boolean
) => {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element || isBusy || !isTypical) return
    const observer = new ResizeObserver(() => {
      if (element.offsetHeight === 0) return
      lastHeight = element.offsetHeight
      if (isOfParts) lastPartsHeight = lastHeight
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [isBusy, isOfParts, isTypical])
  const height = isOfParts ? lastPartsHeight : lastHeight
  return { ref, minH: isBusy ? `${height}px` : undefined }
}
