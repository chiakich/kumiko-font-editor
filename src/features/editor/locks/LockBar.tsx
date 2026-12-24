import { Flex, Text } from '@chakra-ui/react'
import { Lock } from 'iconoir-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { GlyphData } from '@/domain'
import { BarButton } from '@/features/editor/canvas/workspace/components/BarButton'
import {
  unlockAll,
  useLockedPathIds,
} from '@/features/editor/locks/contourLocks'
import { editOnlySelection } from '@/features/editor/locks/lockActions'

// Read by the bars at the left, which are below these on a phone.
export const TOP_BARS_HEIGHT = '--canvas-top-bars-height'

const shareHeight = (bars: HTMLElement | null) => {
  if (!bars) return
  const { style } = bars.parentElement!
  const share = () =>
    style.setProperty(TOP_BARS_HEIGHT, `${bars.offsetHeight}px`)
  share()
  const observer = new ResizeObserver(share)
  observer.observe(bars)
  return () => {
    observer.disconnect()
    style.removeProperty(TOP_BARS_HEIGHT)
  }
}

// At the top, as the box of a whole character reaches down to the toolbar.
export function CanvasTopBars({ children }: { children: ReactNode }) {
  return (
    <Flex
      ref={shareHeight}
      position="absolute"
      left="50%"
      top={{ base: 14, md: 4 }}
      transform="translateX(-50%)"
      direction="column"
      align="center"
      gap={1.5}
      w="max-content"
      // Leaves room for the buttons at both sides.
      maxW="calc(100% - 112px)"
      pointerEvents="none"
      css={{ '& > *': { pointerEvents: 'auto' } }}
    >
      {children}
    </Flex>
  )
}

export function LockNotice({ glyph }: { glyph: GlyphData }) {
  const { t } = useTranslation()
  const count = useLockedPathIds(glyph).size
  if (count === 0) return null
  return (
    <Flex
      // The bar is dark in both modes.
      className="dark"
      colorPalette="gray"
      align="center"
      gap={2}
      pl={3}
      pr={1}
      py={1}
      borderRadius="sm"
      bg="rgba(8, 11, 13, 0.9)"
      border="1px solid"
      borderColor="whiteAlpha.400"
      color="whiteAlpha.900"
      backdropFilter="blur(10px)"
    >
      <Lock width={14} height={14} aria-hidden="true" />
      <Text fontSize="xs" whiteSpace="nowrap" role="status">
        {t('editor.locks.count', { count })}
      </Text>
      <BarButton
        title={t('editor.locks.unlockAllHint')}
        onClick={() => unlockAll(glyph.id)}
      >
        {t('editor.locks.unlockAll')}
      </BarButton>
    </Flex>
  )
}

export function EditOnlyButton({ glyph }: { glyph: GlyphData }) {
  const { t } = useTranslation()
  return (
    <BarButton
      title={t('editor.locks.editOnlyHint')}
      onClick={() => editOnlySelection(glyph.id)}
    >
      {t('editor.locks.editOnly')}
    </BarButton>
  )
}
