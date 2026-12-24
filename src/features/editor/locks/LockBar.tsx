import { Flex, Text } from '@chakra-ui/react'
import { Lock } from 'iconoir-react'
import { memo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { BAR_RADIUS, ROUND_CONTROLS } from '@/features/common/capsule'
import type { GlyphData } from '@/domain'
import { BarButton } from '@/features/editor/canvas/workspace/components/BarButton'
import {
  unlockAll,
  useLockedPathIds,
} from '@/features/editor/locks/contourLocks'
import { editOnlySelection } from '@/features/editor/locks/lockActions'
import { PHONE_BARS_TOP } from '@/features/editor/windows/freeArea'

const SMALL_PHONE = '@media (max-width: 374px)'

// At the top, as the box of a whole character reaches down to the toolbar.
export function CanvasTopBars({ children }: { children: ReactNode }) {
  return (
    <Flex
      position="absolute"
      left="50%"
      top={{ base: `${PHONE_BARS_TOP}px`, lg: '76px', xl: '16px' }}
      transform="translateX(-50%)"
      direction="column"
      align="center"
      gap={1.5}
      w="max-content"
      // Leaves room for the bars and windows at both sides.
      maxW={{
        base: 'calc(100% - 16px)',
        lg: 'calc(100% - 620px)',
        xl: 'calc(100% - 660px)',
      }}
      zIndex={5}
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
      borderRadius={BAR_RADIUS}
      css={ROUND_CONTROLS}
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

export const EditOnlyButton = memo(function EditOnlyButton({
  glyphId,
}: {
  glyphId: string
}) {
  const { t } = useTranslation()
  return (
    <BarButton
      title={t('editor.locks.editOnlyHint')}
      aria-label={t('editor.locks.editOnly')}
      onClick={() => editOnlySelection(glyphId)}
    >
      <Lock width={14} height={14} aria-hidden="true" />
      <Text as="span" css={{ [SMALL_PHONE]: { display: 'none' } }}>
        {t('editor.locks.editOnly')}
      </Text>
    </BarButton>
  )
})
