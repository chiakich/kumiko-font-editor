import { Box } from '@chakra-ui/react'
import { useMemo, useSyncExternalStore } from 'react'
import {
  getEditorViewTransitionLandingGlyphId,
  subscribeEditorViewTransitionLanding,
} from '@/features/common/viewTransition/editorViewTransitionLandingStore'
import { GlyphPreview } from '@/features/common/glyphPreview/GlyphPreview'
import { useFreeBox } from '@/features/editor/windows/freeArea'
import { useStore } from '@/store'

export function EditorViewTransitionLanding() {
  const fontData = useStore((state) => state.fontData)
  const glyphMap = useMemo(() => fontData?.glyphs ?? {}, [fontData?.glyphs])
  const landingGlyphId = useSyncExternalStore(
    subscribeEditorViewTransitionLanding,
    getEditorViewTransitionLandingGlyphId,
    getEditorViewTransitionLandingGlyphId
  )
  const landingGlyph = landingGlyphId
    ? (glyphMap[landingGlyphId] ?? null)
    : null

  const { top, left, width, height } = useFreeBox()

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
