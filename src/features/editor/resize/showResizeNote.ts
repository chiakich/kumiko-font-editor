import { toaster } from '@/components/ui/toaster'
import i18n from '@/i18n'
import type { ResizeNote } from '@/lib/components/partResize'

const TOAST_ID = 'resize-note'

const MESSAGES: Record<ResizeNote, string> = {
  noRoom: 'editor.resizeNoRoom',
  tooLarge: 'editor.resizeTooLarge',
  check: 'editor.resizeCheck',
}

// One toast for all, as resizing takes several tries.
export const showResizeNote = (note: ResizeNote | null) => {
  if (!note) {
    toaster.dismiss(TOAST_ID)
    return
  }
  const toast = {
    title: i18n.t(MESSAGES[note]),
    type: 'info' as const,
    duration: 5000,
  }
  if (toaster.isVisible(TOAST_ID)) {
    toaster.update(TOAST_ID, toast)
  } else {
    toaster.create({ id: TOAST_ID, ...toast })
  }
}
