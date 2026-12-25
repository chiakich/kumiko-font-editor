const MEASURING_SHARE = 0.02
const MAX_PAUSE_MS = 300

// Moving points goes first, so measuring takes only a small share of the time and
// the last answer stands in between.
export const createPace = (requestUpdate: () => void) => {
  let last: unknown = null
  let next = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    end: () => {
      clearTimeout(timer)
      timer = undefined
      last = null
      next = 0
    },
    run: <T>(measure: () => T): T => {
      const start = performance.now()
      if (start < next) {
        timer ??= setTimeout(() => {
          timer = undefined
          requestUpdate()
        }, next - start)
        return last as T
      }
      const result = measure()
      const end = performance.now()
      next = end + Math.min((end - start) / MEASURING_SHARE, MAX_PAUSE_MS)
      last = result
      return result
    },
  }
}
