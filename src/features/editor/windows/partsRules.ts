// `unknown`: the parts of the drawing cannot be told apart.
export type PartsNeed = 'loading' | 'unknown' | 'missing' | 'complete'

export interface PartsWindow {
  glyphId: string | null
  isOpen: boolean
  isByHand: boolean
  // Whether the parts of this character were looked at.
  isSettled: boolean
  // The last part closed it, which an undo takes back.
  isDone: boolean
  closedFor: readonly string[]
}

export const CLOSED_PARTS: PartsWindow = {
  glyphId: null,
  isOpen: false,
  isByHand: false,
  isSettled: false,
  isDone: false,
  closedFor: [],
}

export const followParts = (
  before: PartsWindow,
  glyphId: string | null,
  need: PartsNeed
): PartsWindow => {
  const isNew = glyphId !== before.glyphId
  const isSettled = need !== 'loading'
  if (before.isOpen && before.isByHand) {
    return isNew || isSettled !== before.isSettled
      ? { ...before, glyphId, isSettled, isDone: false }
      : before
  }
  // Until it can be told, a window that is open does not blink.
  if (need === 'loading') {
    return isNew
      ? { ...before, glyphId, isSettled: false, isDone: false }
      : before
  }
  const isOpening = isNew || !before.isSettled
  const mayOpen =
    need === 'missing' &&
    // Strokes that are taken away later are no reason to come up.
    (isOpening || before.isDone) &&
    !before.closedFor.includes(glyphId ?? '')
  const staysOpen = !isOpening && before.isOpen && need !== 'complete'
  const isOpen = mayOpen || staysOpen
  const isDone =
    need === 'complete' && !isOpening && (before.isOpen || before.isDone)
  return isOpening || isOpen !== before.isOpen || isDone !== before.isDone
    ? { ...before, glyphId, isOpen, isByHand: false, isSettled: true, isDone }
    : before
}

// By itself for a character that was just opened, not later or by hand.
export const movesFreeArea = (
  before: PartsWindow,
  after: PartsWindow,
  // It covers half of the screen, so the last part gives much room back.
  isSheet = false
) => {
  if (before.isOpen === after.isOpen) return false
  if (isSheet && (after.isDone || (before.isDone && !after.isByHand))) {
    return true
  }
  if (after.isOpen) return !after.isByHand && !before.isDone
  return (
    after.isSettled && (!before.isSettled || after.glyphId !== before.glyphId)
  )
}

// When the editor is left, so that the same character counts as opened anew.
export const leaveParts = (before: PartsWindow): PartsWindow => ({
  ...before,
  glyphId: null,
  isOpen: before.isOpen && before.isByHand,
  isSettled: false,
  isDone: false,
})

export const openParts = (before: PartsWindow): PartsWindow => ({
  ...before,
  isOpen: true,
  isByHand: true,
  isDone: false,
  closedFor: before.closedFor.filter((id) => id !== before.glyphId),
})

export const closeParts = (before: PartsWindow): PartsWindow => ({
  ...before,
  isOpen: false,
  isByHand: false,
  isDone: false,
  closedFor:
    before.glyphId === null || before.closedFor.includes(before.glyphId)
      ? before.closedFor
      : [...before.closedFor, before.glyphId],
})
