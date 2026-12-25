import type { ChangeReceipt } from '@/features/common/glyphInspector/utils/changeReceipt'

export interface GitStatus {
  pendingGlyphCount: number
  conflictCount: number
  hasSubmitError: boolean
  isSubmitting: boolean
  isSignedIn: boolean
  // Nothing is known of the repository yet.
  isComparing: boolean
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

// The report is only read again with the send window, so edits since are added.
export const countUnsentGlyphs = (
  { glyphLines }: Pick<ChangeReceipt, 'glyphLines'>,
  comparedGlyphIds: readonly string[],
  changedGlyphIds: readonly string[]
) => {
  const compared = new Set(comparedGlyphIds)
  return new Set([
    ...glyphLines.map(({ glyphId }) => glyphId),
    ...changedGlyphIds.filter((id) => !compared.has(id)),
  ]).size
}

// A conflict is in the way of sending, so it matters more than the count.
export const getSendState = ({
  pendingGlyphCount,
  conflictCount,
  hasSubmitError,
  isSubmitting,
  isSignedIn,
  isComparing,
  hasFontChanges,
}: GitStatus) => {
  const kind: keyof typeof TEXTS = isSubmitting
    ? 'sending'
    : conflictCount > 0
      ? 'conflicts'
      : hasSubmitError
        ? 'failed'
        : isComparing && (pendingGlyphCount === 0 || !isSignedIn)
          ? 'comparing'
          : !isSignedIn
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
