import type { KeyboardEvent } from 'react'
import { isComposing } from '@/features/editor/comments/isComposing'

// Marks the button that a window gives the focus back to.
export const OPENER = 'data-window-opener'

export const focusOpener = (name: string) =>
  [...document.querySelectorAll<HTMLElement>(`[${OPENER}="${name}"]`)]
    .find((element) => element.offsetParent !== null)
    ?.focus()

export const closeOnEscape =
  (name: string, close: () => void) => (event: KeyboardEvent) => {
    // Menus and dialogs of a window are elsewhere on the page.
    const isInside = event.currentTarget.contains(event.target as Node)
    if (
      event.key !== 'Escape' ||
      event.defaultPrevented ||
      !isInside ||
      isComposing(event)
    ) {
      return
    }
    event.stopPropagation()
    close()
    focusOpener(name)
  }
