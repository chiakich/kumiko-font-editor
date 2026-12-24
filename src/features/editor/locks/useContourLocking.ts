import { useEffect, type RefObject } from 'react'
import type { GlyphData } from '@/domain'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import {
  getLockedPathIds,
  useLockedPathIds,
} from '@/features/editor/locks/contourLocks'
import {
  lockSelection,
  toggleIsolation,
} from '@/features/editor/locks/lockActions'
import type { SceneController } from '@/features/editor/tools'
import { useStableCallback } from '@/hooks/useStableCallback'
import { isContourLocked } from '@/lib/glyph/lockedContours'
import { useStore } from '@/store'
import { useContourLocks } from '@/store/contourLocks'

// Undo, select all and other parts of the app can select what is locked.
const deselectLocked = (glyphId: string) => {
  const {
    fontData,
    selectedNodeIds,
    selectedSegment,
    setSelectedNodeIds,
    setSelectedSegment,
  } = useStore.getState()
  const locked = getLockedPathIds(fontData?.glyphs[glyphId])
  if (locked.size === 0) return
  const kept = selectedNodeIds.filter((key) => !locked.has(key.split(':')[0]!))
  if (kept.length < selectedNodeIds.length) setSelectedNodeIds(kept)
  if (selectedSegment && locked.has(selectedSegment.pathId)) {
    setSelectedSegment(null)
  }
}

interface ContourLockingOptions {
  glyph: GlyphData | null
  toolId: ToolId
  canEdit: boolean
  sceneControllerRef: RefObject<SceneController | null>
}

export const useContourLocking = ({
  glyph,
  toolId,
  canEdit,
  sceneControllerRef,
}: ContourLockingOptions) => {
  const lockedPathIds = useLockedPathIds(glyph)
  const glyphId = glyph?.id

  useEffect(() => {
    const controller = sceneControllerRef.current
    if (!controller) return
    controller.sceneModel.lockedPathIds = lockedPathIds
    const contour = controller.selectedPathHit?.segment.contourIndex
    if (
      contour !== undefined &&
      isContourLocked(controller.sceneModel, contour)
    ) {
      controller.setSelectedPathHit(undefined)
    }
    controller.setHoverSelection(new Set())
    controller.setHoverPathHit(undefined)
    controller.canvasController.requestUpdate()
  }, [lockedPathIds, sceneControllerRef])

  useEffect(() => {
    if (!glyphId) return
    const update = () => deselectLocked(glyphId)
    update()
    const stops = [
      useContourLocks.subscribe(update),
      useStore.subscribe((now, before) => {
        if (
          now.selectedNodeIds !== before.selectedNodeIds ||
          now.selectedSegment !== before.selectedSegment ||
          now.fontData?.glyphs[glyphId] !== before.fontData?.glyphs[glyphId]
        ) {
          update()
        }
      }),
    ]
    return () => stops.forEach((stop) => stop())
  }, [glyphId])

  // True when the key was meant for the locks.
  const handleLockKey = useStableCallback((event: KeyboardEvent) => {
    if (
      event.key.toLowerCase() !== 'l' ||
      event.altKey ||
      !glyphId ||
      !canEdit ||
      ['text', 'tracing', 'hand'].includes(toolId)
    ) {
      return false
    }
    // A drag still holds the points that it began with.
    if (!event.repeat && !sceneControllerRef.current?.isDragging) {
      if (event.shiftKey) {
        lockSelection(glyphId)
      } else {
        toggleIsolation(glyphId)
      }
    }
    return true
  })

  return { lockedPathIds, handleLockKey }
}
