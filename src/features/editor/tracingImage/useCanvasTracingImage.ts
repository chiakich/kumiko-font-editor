import { useEffect, useRef, type RefObject } from 'react'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import type { SceneController } from '@/features/editor/tools'
import {
  closeTracingPicker,
  finishAdjusting,
  openTracingGlyph,
  useTracingImageStore,
} from '@/features/editor/tracingImage/tracingImageStore'
import { useStableCallback } from '@/hooks/useStableCallback'

export const useCanvasTracingImage = ({
  projectId,
  glyphId,
  activeToolId,
  onSelectTool,
  sceneControllerRef,
  temporaryToolRef,
}: {
  projectId: string | null
  glyphId: string | null
  activeToolId: ToolId
  onSelectTool: (toolId: ToolId) => void
  sceneControllerRef: RefObject<SceneController | null>
  temporaryToolRef: RefObject<ToolId | null>
}) => {
  const isAdjusting = useTracingImageStore(
    (state) => state.adjustedFrom !== null
  )
  const previousToolRef = useRef<ToolId>('pointer')

  useEffect(() => {
    void openTracingGlyph(projectId, glyphId)
  }, [glyphId, projectId])

  useEffect(
    () => () => {
      finishAdjusting()
      closeTracingPicker()
    },
    []
  )

  // Not through React, which would render the workspace for every move.
  useEffect(() => {
    const show = () => {
      const controller = sceneControllerRef.current
      if (!controller) return
      const { picture, record, isVisible, opacity, adjustedFrom } =
        useTracingImageStore.getState()
      controller.sceneModel.tracingImage =
        picture && record && isVisible
          ? {
              picture,
              box: record.box,
              opacity,
              isAdjusting: adjustedFrom !== null,
            }
          : undefined
      controller.canvasController.requestUpdate()
    }
    show()
    return useTracingImageStore.subscribe(show)
  }, [sceneControllerRef])

  const followAdjusting = useStableCallback((isStarted: boolean) => {
    const tool = temporaryToolRef.current ?? activeToolId
    if (isStarted) {
      previousToolRef.current =
        tool === 'text' || tool === 'hand' ? 'pointer' : tool
      onSelectTool('tracing')
    } else if (tool === 'tracing') {
      onSelectTool(previousToolRef.current)
    }
  })
  useEffect(() => followAdjusting(isAdjusting), [followAdjusting, isAdjusting])

  return {
    settleTool: () => {
      const tool = temporaryToolRef.current ?? activeToolId
      temporaryToolRef.current = null
      finishAdjusting()
      return tool === 'tracing' ? previousToolRef.current : tool
    },
  }
}
