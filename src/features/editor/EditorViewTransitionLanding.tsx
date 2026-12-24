import { Box } from '@chakra-ui/react'
import { useMemo, useSyncExternalStore } from 'react'
import {
  getEditorViewTransitionLandingGlyphId,
  subscribeEditorViewTransitionLanding,
} from '@/features/common/viewTransition/editorViewTransitionLandingStore'
import { GlyphPreview } from '@/features/common/glyphPreview/GlyphPreview'
import { useFitBox } from '@/features/editor/windows/freeArea'
import {
  buildGlyphPreviewData,
  buildGlyphPreviewFontRect,
} from '@/lib/glyph/glyphPreviewData'
import { useStore } from '@/store'

export function EditorViewTransitionLanding() {
  const fontData = useStore((state) => state.fontData)
  const activeMasterId = useStore((state) => state.activeMasterId)
  const glyphMap = useMemo(() => fontData?.glyphs ?? {}, [fontData?.glyphs])
  const landingGlyphId = useSyncExternalStore(
    subscribeEditorViewTransitionLanding,
    getEditorViewTransitionLandingGlyphId,
    getEditorViewTransitionLandingGlyphId
  )
  const landingGlyph = landingGlyphId
    ? (glyphMap[landingGlyphId] ?? null)
    : null

  const frame = landingGlyph
    ? buildGlyphPreviewFontRect(
        buildGlyphPreviewData(
          landingGlyph,
          glyphMap,
          fontData?.unitsPerEm,
          activeMasterId
        )
      )
    : null
  const content = frame
    ? { width: frame.xMax - frame.xMin, height: frame.yMax - frame.yMin }
    : undefined
  const { top, left, width, height } = useFitBox(content)

  return (
    <Box
      position="fixed"
      top={`${top}px`}
      left={`${left}px`}
      w={`${width}px`}
      h={`${height}px`}
      color="white"
      pointerEvents="none"
      aria-hidden="true"
      style={{ viewTransitionName: 'glyph-preview' }}
    >
      {landingGlyph ? (
        <GlyphPreview
          glyph={landingGlyph}
          glyphMap={glyphMap}
          inheritFallbackColor
        />
      ) : null}
    </Box>
  )
}
