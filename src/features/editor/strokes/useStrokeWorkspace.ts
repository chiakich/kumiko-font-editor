import { useEffect, type RefObject } from 'react'
import { toaster } from '@/components/ui/toaster'
import { activeLayer, getActiveLayerId, type GlyphData } from '@/domain'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import { useFontWeights } from '@/features/editor/strokes/fontWeight'
import { isPenMode } from '@/features/editor/strokes/penMode'
import {
  finishDrawing,
  setActiveStrokePoint,
  useStrokeState,
} from '@/features/editor/strokes/strokeState'
import type { SceneController } from '@/features/editor/tools'
import i18n from '@/i18n'
import { selectWholePaths } from '@/features/editor/strokes/selectedStrokes'
import { getStroke } from '@/lib/strokes/stroke'
import { useStore } from '@/store'

let hasSaidSo = false

// An outline that was changed by hand has no centre line any more.
const lostStroke = (before: GlyphData, after: GlyphData) => {
  if (getActiveLayerId(before) !== getActiveLayerId(after)) return false
  const [old, now] = [activeLayer(before).paths, activeLayer(after).paths]
  if (old === now) return false
  const paths = new Map(now.map((path) => [path.id, path]))
  const oldIds = new Set(old.map(({ id }) => id))
  const hasNewPaths = now.some(({ id }) => !oldIds.has(id))
  return old.some((path) => {
    const next = paths.get(path.id)
    if (next === path || !getStroke(path)) return false
    // Cutting or merging puts other contours in its place.
    if (!next) return hasNewPaths
    return next.nodes !== path.nodes && !getStroke(next)
  })
}

export const useStrokeWorkspace = (
  glyphId: string | null,
  toolId: ToolId,
  sceneControllerRef: RefObject<SceneController | null>
) => {
  useFontWeights(toolId === 'stroke')

  useEffect(() => {
    if (isPenMode(toolId)) useStrokeState.setState({ penMode: toolId })
    // The hand only moves the canvas in between.
    if (toolId !== 'stroke' && toolId !== 'hand') finishDrawing()
  }, [toolId])

  useEffect(
    () => () => {
      finishDrawing()
      setActiveStrokePoint(null)
    },
    [glyphId]
  )

  useEffect(
    () =>
      useStrokeState.subscribe(({ activePoint }, before) => {
        const controller = sceneControllerRef.current
        if (activePoint === before.activePoint || !controller) return
        controller.sceneModel.activeStrokePoint = activePoint
        controller.canvasController.requestUpdate()
      }),
    [sceneControllerRef]
  )

  // Undo can bring back an outline with other points than the selected ones.
  useEffect(() => {
    if (!glyphId || (toolId !== 'pointer' && toolId !== 'stroke')) return
    return useStore.subscribe(({ fontData, selectedNodeIds }, before) => {
      const glyph = fontData?.glyphs[glyphId]
      if (!glyph || fontData === before.fontData) return
      const whole = selectWholePaths(glyph, selectedNodeIds)
      if (whole !== selectedNodeIds) {
        useStore.getState().setSelectedNodeIds(whole)
      }
    })
  }, [glyphId, toolId])

  useEffect(() => {
    if (!glyphId) return
    return useStore.subscribe(({ fontData }, { fontData: old }) => {
      const [after, before] = [fontData?.glyphs[glyphId], old?.glyphs[glyphId]]
      if (hasSaidSo || !after || !before || after === before) return
      if (lostStroke(before, after)) {
        hasSaidSo = true
        toaster.create({
          title: i18n.t('editor.strokeLost'),
          type: 'info',
          duration: 7000,
        })
      }
    })
  }, [glyphId])
}
