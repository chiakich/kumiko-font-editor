import type { ChangeReceipt } from '@/features/common/glyphInspector/utils/changeReceipt'

export interface GitStatus {
  pendingGlyphCount: number
  conflictCount: number
  hasSubmitError: boolean
  isSubmitting: boolean
  isSignedIn: boolean
  // Nothing is known of the repository yet.
  isComparing: boolean
  // It may never answer, so what is known here has to do.
  isComparingSlowly: boolean
  hasFontChanges: boolean
}

const TEXTS = {
  sending: 'projectBar.sending',
  conflicts: 'projectBar.sendConflicts',
  failed: 'projectBar.sendFailed',
  signedOut: 'projectBar.signIn',
  comparing: 'projectBar.comparing',
  pending: 'projectBar.send',
  fontChanges: 'projectBar.sendFontChanges',
  clean: 'projectBar.nothingToSend',
} as const

// The report is only read again with the send window.
export const countUnsentGlyphs = (
  { glyphLines }: Pick<ChangeReceipt, 'glyphLines'>,
  editedSince: readonly string[]
) => new Set([...glyphLines.map(({ glyphId }) => glyphId), ...editedSince]).size

// A conflict is in the way of sending, so it matters more than the count.
export const getSendState = ({
  pendingGlyphCount,
  conflictCount,
  hasSubmitError,
  isSubmitting,
  isSignedIn,
  isComparing,
  isComparingSlowly,
  hasFontChanges,
}: GitStatus) => {
  const hasChanges = pendingGlyphCount > 0 || hasFontChanges
  const canTell = isComparingSlowly
    ? hasChanges
    : isSignedIn && pendingGlyphCount > 0
  const kind: keyof typeof TEXTS = isSubmitting
    ? 'sending'
    : conflictCount > 0
      ? 'conflicts'
      : hasSubmitError
        ? 'failed'
        : isComparing && !canTell
          ? 'comparing'
          : !isSignedIn && !isComparing
            ? 'signedOut'
            : pendingGlyphCount > 0
              ? 'pending'
              : hasFontChanges
                ? 'fontChanges'
                : 'clean'
  return {
    kind,
    textKey: TEXTS[kind],
    count: kind === 'conflicts' ? conflictCount : pendingGlyphCount,
  }
}
