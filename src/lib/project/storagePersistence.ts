import { createStoredFlag } from '@/lib/preferences/storedFlag'

const wasAsked = createStoredFlag('kumiko:storage-question-shown')
let isDone = false

// Other browsers decide by themselves and show nothing.
const showsQuestion = () => /\bFirefox\//.test(navigator.userAgent)

// Without this the browser may delete the projects to free space, and Safari
// after some days without a visit.
export const keepStorage = async (hasEdits: boolean) => {
  const storage = globalThis.navigator?.storage
  if (isDone || !storage?.persist) return
  if (showsQuestion() && (!hasEdits || wasAsked.get())) return
  isDone = true
  try {
    if (await storage.persisted()) return
    if (showsQuestion()) wasAsked.set(true)
    await storage.persist()
  } catch (error) {
    console.warn('Asking the browser to keep the projects failed.', error)
  }
}
