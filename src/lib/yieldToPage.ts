const MAX_FRAME_WAIT_MS = 100

// Lets a frame be drawn first. A hidden page or worker draws none.
export const yieldToPage = () =>
  new Promise<void>((resolve) => {
    if (typeof document === 'undefined' || document.hidden) {
      const { port1, port2 } = new MessageChannel()
      port1.onmessage = () => {
        port1.close()
        resolve()
      }
      port2.postMessage(null)
      return
    }
    const timer = setTimeout(resolve, MAX_FRAME_WAIT_MS)
    requestAnimationFrame(() => {
      clearTimeout(timer)
      setTimeout(resolve, 0)
    })
  })

const SLICE_MS = 8

// Tells whether it has let the page go on.
export const createPacer = () => {
  let start = performance.now()
  return async () => {
    if (performance.now() - start < SLICE_MS) return false
    await yieldToPage()
    start = performance.now()
    return true
  }
}
