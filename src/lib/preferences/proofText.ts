const PREFIX = 'kumiko.project.proofText.v1.'

export const loadProofText = (projectId: string | null) => {
  try {
    return projectId
      ? (globalThis.localStorage?.getItem(PREFIX + projectId) ?? '')
      : ''
  } catch {
    return ''
  }
}

export const saveProofText = (projectId: string | null, text: string) => {
  if (!projectId) return
  try {
    if (text) {
      globalThis.localStorage?.setItem(PREFIX + projectId, text)
    } else {
      globalThis.localStorage?.removeItem(PREFIX + projectId)
    }
  } catch {
    // It then lasts until the page is closed.
  }
}
