import { useEffect, type RefObject } from 'react'
import { toaster } from '@/components/ui/toaster'
import {
  activeLayer,
  getActiveLayerId,
  type GlyphData,
  type PathData,
} from '@/domain'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import { useFontWeights } from '@/features/editor/strokes/fontWeight'
import { isPenMode } from '@/features/editor/strokes/penMode'
import {
  finishDrawing,
  setActiveStrokePoint,
  useStrokeState,
} from '@/features/editor/strokes/strokeState'
import type { SceneController } from '@/features/editor/tools'
import { watchForPen } from '@/features/editor/tools/penInput'
import i18n from '@/i18n'
import { selectWholePaths } from '@/features/editor/strokes/selectedStrokes'
import { followActivePoint } from '@/features/editor/strokes/strokePoint'
import { isEmptyGlyphToEdit } from '@/lib/glyph/glyphBlankness'
import { getStroke } from '@/lib/strokes/stroke'
import { useStore } from '@/store'

let hasToldOfEdits = false
let note: { id: string; glyphId: string; pathIds: string[] } | null = null

// An outline that was changed by hand has no centre line any more.
export const findLostStrokes = (
  before: GlyphData,
  after: GlyphData,
  // Strokes that a part took the place of were shown and are gone.
  swapped: readonly PathData[] = []
) => {
  const lost = { edited: [] as string[], replaced: [] as string[] }
  if (getActiveLayerId(before) !== getActiveLayerId(after)) return lost
  const [old, now] = [activeLayer(before).paths, activeLayer(after).paths]
  if (old === now) return lost
  const paths = new Map(now.map((path) => [path.id, path]))
  const oldIds = new Set(old.map(({ id }) => id))
  const hasNewPaths = now.some(({ id }) => !oldIds.has(id))
  for (const path of old) {
    const next = paths.get(path.id)
    if (next === path || !getStroke(path)) continue
    // Cutting or merging puts other contours in its place.
    if (!next) {
      if (hasNewPaths && !swapped.some(({ id }) => id === path.id)) {
        lost.replaced.push(path.id)
      }
    } else if (next.nodes !== path.nodes && !getStroke(next)) {
      lost.edited.push(path.id)
    }
  }
  return lost
}

const tellOfLostStrokes = (
  before: GlyphData,
  after: GlyphData,
  swapped?: readonly PathData[]
) => {
  if (note?.glyphId === after.id) {
    const { id, pathIds } = note
    const { paths } = activeLayer(after)
    const isBack = pathIds.every((pathId) =>
      paths.some((path) => path.id === pathId && getStroke(path))
    )
    if (isBack) {
      toaster.dismiss(id)
      note = null
    }
  }
  const { edited, replaced } = findLostStrokes(before, after, swapped)
  // Points are moved on purpose, but a merge takes strokes unnoticed.
  if (replaced.length === 0 && (edited.length === 0 || hasToldOfEdits)) return
  if (edited.length > 0) hasToldOfEdits = true
  if (note) toaster.dismiss(note.id)
  note = {
    id: toaster.create({
      title: i18n.t('editor.strokeLost'),
      type: 'info',
      duration: 7000,
    }),
    glyphId: after.id,
    pathIds: [...edited, ...replaced],
  }
}

export const useStrokeWorkspace = (
  glyphId: string | null,
  toolId: ToolId,
  sceneControllerRef: RefObject<SceneController | null>
) => {
  const isEmpty = useStore(({ fontData }) => {
    const glyph = fontData?.glyphs[glyphId ?? '']
    return glyph !== undefined && isEmptyGlyphToEdit(glyph)
  })
  useFontWeights(toolId === 'stroke' || toolId === 'brush', isEmpty)
  useEffect(watchForPen, [])

  useEffect(() => {
    if (isPenMode(toolId)) useStrokeState.setState({ penMode: toolId })
    // The hand and the ruler change nothing in between.
    if (!['stroke', 'hand', 'ruler'].includes(toolId)) finishDrawing()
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
    return useStore.subscribe(({ fontData }, old) => {
      const [after, before] = [
        fontData?.glyphs[glyphId],
        old.fontData?.glyphs[glyphId],
      ]
      if (!after || !before || after === before) return
      followActivePoint(before, after)
      tellOfLostStrokes(before, after, old.partReplacementPreview?.removed)
    })
  }, [glyphId])
}
