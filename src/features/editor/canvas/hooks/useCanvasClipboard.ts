import { useCallback } from 'react'
import { activeLayer, type FontData } from '@/domain'
import { pickOutlineKind } from '@/lib/strokes/reshapeStroke'
import type { SelectedSegmentState } from '@/store'
import { useStore } from '@/store'
import {
  buildClipboardPayloadFromSelection,
  materializeClipboardPaths,
  parseClipboardPathsText,
  serializeClipboardPathsAsSvg,
} from '@/features/editor/canvas/utils/clipboardPaths'
import {
  pasteTracingImage,
  type PastedContent,
} from '@/features/editor/tracingImage/incomingPictures'

interface UseCanvasClipboardOptions {
  activeEditorGlyphId: string | null
  deleteSelectedNodes: (
    glyphId: string,
    nodeIds: string[],
    isOnlyHere?: boolean
  ) => void
  fontData: FontData | null
  selectedNodeIds: string[]
  selectedSegment: SelectedSegmentState | null
  setSelectedNodeIds: (ids: string[]) => void
}

export function useCanvasClipboard({
  activeEditorGlyphId,
  deleteSelectedNodes,
  fontData,
  selectedNodeIds,
  selectedSegment,
  setSelectedNodeIds,
}: UseCanvasClipboardOptions) {
  const copySelection = useCallback(async () => {
    if (!fontData || !activeEditorGlyphId) {
      return
    }

    const glyph = fontData.glyphs[activeEditorGlyphId]
    if (!glyph) {
      return
    }

    const payload = buildClipboardPayloadFromSelection(
      glyph,
      selectedNodeIds,
      selectedSegment
    )
    if (!payload) {
      return
    }

    await writeClipboardSvg(serializeClipboardPathsAsSvg(payload))
  }, [activeEditorGlyphId, fontData, selectedNodeIds, selectedSegment])

  const cutSelection = useCallback(async () => {
    if (!activeEditorGlyphId || selectedNodeIds.length === 0) {
      return
    }

    await copySelection()
    // Pasting would bring back only the outline of this master.
    deleteSelectedNodes(activeEditorGlyphId, selectedNodeIds, true)
  }, [activeEditorGlyphId, copySelection, deleteSelectedNodes, selectedNodeIds])

  const pasteSelection = useCallback(
    async (pasted?: Promise<PastedContent | null>) => {
      if (!activeEditorGlyphId) {
        return
      }

      const content = (await pasted) ?? null
      const clipboardText =
        content?.text ?? (await navigator.clipboard.readText())
      const payload = parseClipboardPathsText(clipboardText)
      if (!payload) {
        await pasteTracingImage(clipboardText, content)
        return
      }

      const store = useStore.getState()
      const glyph = store.fontData?.glyphs[activeEditorGlyphId]
      const paths = materializeClipboardPaths(
        payload,
        undefined,
        pickOutlineKind(glyph ? activeLayer(glyph).paths : [], store.fontData)
      )
      if (!paths.length) {
        return
      }

      for (const path of paths) {
        store.createPath(activeEditorGlyphId, path)
      }

      setSelectedNodeIds(
        paths.flatMap((path) =>
          path.nodes.map((node) => `${path.id}:${node.id}`)
        )
      )
    },
    [activeEditorGlyphId, setSelectedNodeIds]
  )

  return {
    copySelection,
    cutSelection,
    pasteSelection,
  }
}

async function writeClipboardSvg(svgText: string | null) {
  if (!svgText) {
    return
  }

  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
    const svgBlob = new Blob([svgText], { type: 'image/svg+xml' })
    const htmlBlob = new Blob([svgText], { type: 'text/html' })
    const plainTextBlob = new Blob([svgText], { type: 'text/plain' })
    const richTypes: Record<string, Blob> = {
      'text/plain': plainTextBlob,
      'text/html': htmlBlob,
    }

    if (canWriteClipboardType('image/svg+xml')) {
      richTypes['image/svg+xml'] = svgBlob
    }

    try {
      await navigator.clipboard.write([new ClipboardItem(richTypes)])
      return
    } catch {
      try {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/plain': plainTextBlob,
            'text/html': htmlBlob,
          }),
        ])
        return
      } catch {
        // Fall through to plain SVG text. Kumiko can parse it back on paste.
      }
    }
  }

  await navigator.clipboard.writeText(svgText)
}

function canWriteClipboardType(type: string) {
  return (
    typeof ClipboardItem.supports !== 'function' || ClipboardItem.supports(type)
  )
}
