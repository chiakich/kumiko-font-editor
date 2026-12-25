import { useEffect } from 'react'
import { shouldIgnoreGlobalShortcut } from '@/features/common/keyboardShortcutTargets'
import { stepHistory } from '@/features/common/stepHistory'

/**
 * Wires Cmd/Ctrl+Z (undo) and Cmd/Ctrl+Shift+Z / Cmd/Ctrl+Y (redo) to the
 * zundo temporal store so font edits made from the overview (e.g. batch
 * transforms) can be reverted. The editor canvas has its own equivalent
 * inside useCanvasKeyboardShortcuts; this is the overview-only counterpart.
 */
export function useHistoryShortcuts() {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!event.metaKey && !event.ctrlKey) {
        return
      }

      const key = event.key.toLowerCase()
      if (key !== 'z' && key !== 'y') {
        return
      }

      if (shouldIgnoreGlobalShortcut(event.target)) {
        return
      }

      event.preventDefault()
      stepHistory(key === 'y' || event.shiftKey ? 'redo' : 'undo')
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [])
}
