import { Box, Button, Flex, Text } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import { BAR_RADIUS, ROUND_CONTROLS } from '@/features/common/capsule'
import { useGlyphInsight } from '@/features/editor/insight/glyphInsight'
import {
  ABOVE_TOOLBAR,
  TOOLBAR_CENTER,
} from '@/features/editor/windows/freeArea'
import { TOUCH_BAR } from '@/features/editor/windows/touchSizes'
import { keepNoteAbove } from '@/features/editor/masters/noteOffset'
import { findTracingPlaces } from '@/features/editor/tracingImage/tracingPlaces'
import { TracingImagePicker } from '@/features/editor/tracingImage/TracingImagePicker'
import {
  cancelAdjusting,
  finishAdjusting,
  setTracingImage,
  useTracingImageStore,
} from '@/features/editor/tracingImage/tracingImageStore'
import { usePictureDrop } from '@/features/editor/tracingImage/usePictureDrop'
import { getGlyphDisplayCharacter } from '@/lib/glyph/glyphOverview'
import { placeTracingImage, type Size } from '@/lib/tracingImage/placement'
import type { SheetPlace } from '@/lib/tracingImage/sheetPlace'
import { useStore } from '@/store'

export function CanvasTracingImage({ glyphId }: { glyphId: string | null }) {
  const { t } = useTranslation()
  const isAdjusting = useTracingImageStore(
    (state) => state.adjustedFrom !== null
  )
  const picking = useTracingImageStore((state) => state.picking)
  const glyph = useStore((state) =>
    glyphId ? state.fontData?.glyphs[glyphId] : undefined
  )
  const { baseline } = useGlyphInsight()
  const isDropping = usePictureDrop(Boolean(glyph))

  const place = async (picture: Blob, size: Size, sheet: SheetPlace | null) => {
    const places = findTracingPlaces(baseline, sheet)
    if (places) {
      await setTracingImage({ picture, box: placeTracingImage(size, places) })
    }
  }

  return (
    <>
      {isDropping ? (
        <Flex
          position="absolute"
          inset={2}
          align="center"
          justify="center"
          borderRadius="sm"
          border="2px dashed"
          borderColor="#e8590c"
          bg="rgba(255, 255, 255, 0.8)"
          pointerEvents="none"
          zIndex={2}
        >
          <Text fontWeight="800" color="black">
            {t('editor.tracingDrop')}
          </Text>
        </Flex>
      ) : null}
      {isAdjusting ? (
        <Flex
          ref={keepNoteAbove}
          data-tracing-bar=""
          role="toolbar"
          aria-label={t('editor.tracingAdjust')}
          position="absolute"
          left={TOOLBAR_CENTER}
          bottom={ABOVE_TOOLBAR}
          css={{ ...ROUND_CONTROLS, ...TOUCH_BAR }}
          transform="translateX(-50%)"
          align="center"
          gap={3}
          px={3}
          py={2}
          w="max-content"
          maxW="calc(100% - 16px)"
          borderRadius={BAR_RADIUS}
          bg="rgba(8, 11, 13, 0.9)"
          border="1px solid"
          borderColor="rgba(247, 235, 64, 0.58)"
        >
          <Text color="whiteAlpha.900" fontSize="xs">
            {t('editor.tracingAdjustHint')}
          </Text>
          <Box h={6} w="1px" bg="whiteAlpha.300" />
          <Button
            size="xs"
            h={8}
            variant="ghost"
            color="whiteAlpha.900"
            onClick={cancelAdjusting}
          >
            {t('editor.cancel')}
          </Button>
          <Button size="xs" h={8} onClick={finishAdjusting}>
            {t('common.done')}
          </Button>
        </Flex>
      ) : null}
      {picking && glyph ? (
        <TracingImagePicker
          key={picking.id}
          id={picking.id}
          file={picking.file}
          character={getGlyphDisplayCharacter(glyph) || glyph.id}
          onPick={place}
        />
      ) : null}
    </>
  )
}
