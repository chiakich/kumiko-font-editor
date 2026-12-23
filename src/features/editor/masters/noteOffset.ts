// Read by the toaster of the note, which is outside of the canvas.
export const NOTE_OFFSET = '--master-note-offset'

const GAP = 8
const bars = new Set<HTMLElement>()

const place = () => {
  const heights = [...bars].flatMap((bar) => {
    const { top, height } = bar.getBoundingClientRect()
    return height > 0 ? [window.innerHeight - top + GAP] : []
  })
  const { style } = document.documentElement
  if (heights.length > 0) {
    style.setProperty(NOTE_OFFSET, `${Math.max(...heights)}px`)
  } else {
    style.removeProperty(NOTE_OFFSET)
  }
}

// The ref of a bar over the toolbar that the note must not cover.
export const keepNoteAbove = (bar: HTMLElement | null) => {
  if (!bar) return
  bars.add(bar)
  place()
  const observer = new ResizeObserver(place)
  observer.observe(bar)
  window.addEventListener('resize', place)
  return () => {
    bars.delete(bar)
    observer.disconnect()
    window.removeEventListener('resize', place)
    place()
  }
}
