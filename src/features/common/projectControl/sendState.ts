export interface GitStatus {
  // What is not sent yet, as the receipt counts it.
  pendingChangeCount: number
  conflictCount: number
  hasSubmitError: boolean
  isSubmitting: boolean
  isSignedIn: boolean
}

const TEXTS = {
  sending: 'projectBar.sending',
  conflicts: 'projectBar.sendConflicts',
  failed: 'projectBar.sendFailed',
  signedOut: 'projectBar.signIn',
  pending: 'projectBar.send',
  clean: 'projectBar.nothingToSend',
} as const

// A conflict is in the way of sending, so it matters more than the count.
export const getSendState = ({
  pendingChangeCount,
  conflictCount,
  hasSubmitError,
  isSubmitting,
  isSignedIn,
}: GitStatus) => {
  const kind: keyof typeof TEXTS = isSubmitting
    ? 'sending'
    : conflictCount > 0
      ? 'conflicts'
      : hasSubmitError
        ? 'failed'
        : !isSignedIn
          ? 'signedOut'
          : pendingChangeCount > 0
            ? 'pending'
            : 'clean'
  return {
    kind,
    textKey: TEXTS[kind],
    count: kind === 'conflicts' ? conflictCount : pendingChangeCount,
  }
}
