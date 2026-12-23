import {
  cancelAdjusting,
  finishAdjusting,
  moveTracingImage,
  useTracingImageStore,
} from '@/features/editor/tracingImage/tracingImageStore'

const NUDGES: Record<string, [dx: number, dy: number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
}

// While the picture is adjusted, no key may change the glyph behind it.
export const handleTracingKey = (event: KeyboardEvent) => {
  const { record, adjustedFrom } = useTracingImageStore.getState()
  if (!record || !adjustedFrom) return false

  if (event.metaKey || event.ctrlKey) {
    if ('zyacvx'.includes(event.key.toLowerCase())) event.preventDefault()
    return true
  }
  const nudge = NUDGES[event.key]
  if (nudge) {
    const step = event.shiftKey ? 10 : 1
    moveTracingImage({
      ...record.box,
      x: record.box.x + nudge[0] * step,
      y: record.box.y + nudge[1] * step,
    })
  } else if (event.key === 'Enter') {
    const isOnBar =
      event.target instanceof Element &&
      event.target.closest('[data-tracing-bar]')
    if (isOnBar) return true
    finishAdjusting()
  } else if (event.key === 'Escape') {
    cancelAdjusting()
  } else if (event.key !== 'Backspace' && event.key !== 'Delete') {
    // The rest pans or picks a tool, which ends the adjusting.
    return false
  }
  event.preventDefault()
  event.stopPropagation()
  return true
}
