import { useEffect } from 'react'
import { useOutlineMarksStore } from '@/features/common/qualityCheck/outlineMarksStore'
import { useCompareStore } from '@/features/editor/compare/compareStore'
import { useTracingImageStore } from '@/features/editor/tracingImage/tracingImageStore'
import {
  followSelection,
  leaveSheets,
  showDetails,
  showPage,
  toggleRow,
  useWindowStore,
} from '@/features/editor/windows/windowStore'
import { useStore } from '@/store'

const hasSelection = () => {
  const { selectedNodeIds, selectedSegment } = useStore.getState()
  return selectedNodeIds.length > 0 || selectedSegment !== null
}

// A double click on another contour selects nothing in between.
const LEAVE_AFTER_MS = 300

const useFollowSelection = () => {
  useEffect(() => {
    // A press clears the selection that its marquee makes anew.
    let isPressed = false
    let leaving: ReturnType<typeof setTimeout> | undefined
    const follow = () => {
      clearTimeout(leaving)
      if (hasSelection()) followSelection(true)
      else if (!isPressed) {
        leaving = setTimeout(() => followSelection(false), LEAVE_AFTER_MS)
      }
    }
    const press = () => {
      isPressed = true
    }
    const release = () => {
      isPressed = false
      // The canvas handles the release first.
      queueMicrotask(follow)
    }
    followSelection(hasSelection())
    window.addEventListener('pointerdown', press, true)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    const unsubscribe = useStore.subscribe((state, previous) => {
      if (
        state.selectedNodeIds !== previous.selectedNodeIds ||
        state.selectedSegment !== previous.selectedSegment
      ) {
        follow()
      }
      if (
        state.selectedGuideline &&
        state.selectedGuideline !== previous.selectedGuideline
      ) {
        toggleRow('guidelines', true)
        useWindowStore.setState({ tab: 'glyph', page: null })
      }
    })
    return () => {
      clearTimeout(leaving)
      unsubscribe()
      window.removeEventListener('pointerdown', press, true)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
    }
  }, [])
}

// Other screens can ask for a tab, which is taken up once.
const useTabRequest = () => {
  const request = useStore((state) => state.editorPageRequest)
  useEffect(() => {
    if (request === null) return
    showPage(request)
    showDetails('glyph')
    useStore.getState().requestEditorPage(null)
  }, [request])
}

// On a phone the change would otherwise happen behind the sheet.
const useLeaveSheets = () => {
  useEffect(() => {
    const unsubscribe = [
      useStore.subscribe((state, previous) => {
        const hasRenamedGlyph = previous.editorGlyphIds.some(
          (glyphId) => !state.fontData?.glyphs[glyphId]
        )
        const isOtherLine =
          !hasRenamedGlyph &&
          state.editorGlyphIds.join() !== previous.editorGlyphIds.join()
        const isCommentOpened =
          state.openedComment !== previous.openedComment &&
          state.openedComment?.from === 'list'
        if (isOtherLine || isCommentOpened) leaveSheets()
      }),
      useTracingImageStore.subscribe((state, previous) => {
        if (
          (state.adjustedFrom && !previous.adjustedFrom) ||
          (previous.picking && state.record !== previous.record)
        ) {
          leaveSheets()
        }
      }),
      useOutlineMarksStore.subscribe((state, previous) => {
        if (state.opened !== previous.opened && state.opened?.from === 'list') {
          leaveSheets()
        }
      }),
      useCompareStore.subscribe((state, previous) => {
        // Chosen among the characters with the same part.
        if (
          state.isOpen &&
          state.glyphId !== previous.glyphId &&
          useWindowStore.getState().parts.isOpen
        ) {
          leaveSheets()
        }
      }),
    ]
    return () => unsubscribe.forEach((stop) => stop())
  }, [])
}

export const useFollowEditor = () => {
  useFollowSelection()
  useTabRequest()
  useLeaveSheets()
}
