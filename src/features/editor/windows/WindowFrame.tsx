import { Box, Flex, Heading, IconButton } from '@chakra-ui/react'
import { Xmark } from 'iconoir-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { keepNoteAbove } from '@/features/editor/masters/noteOffset'
import {
  EDGE,
  PHONE_NAV_HEIGHT,
  SHEET_SHARE,
  WINDOW_TOP,
  WINDOW_WIDTH,
} from '@/features/editor/windows/freeArea'
import { closeOnEscape, focusOpener } from '@/features/editor/windows/opener'
import { TOUCH_SHEET } from '@/features/editor/windows/touchSizes'
import { useIsWide } from '@/features/editor/windows/windowSize'

const CARD = {
  bg: 'card',
  color: 'foreground',
  border: '1px solid',
  borderColor: 'controlBorder',
} as const

// A window beside the character, and a sheet below it on a phone.
export function WindowFrame({
  name,
  label,
  title,
  side,
  isShown,
  maxHeight,
  isTall = false,
  stickyHeight = 0,
  children,
  onClose,
}: {
  name: string
  label: string
  // On a phone the label is the title.
  title?: string
  side: 'left' | 'right'
  isShown: boolean
  maxHeight?: string
  // A sheet whose content changes while it is open keeps its height.
  isTall?: boolean
  // Of what stays above the content, which would cover a focused control.
  stickyHeight?: number
  children: ReactNode
  onClose?: () => void
}) {
  const { t } = useTranslation()
  const isWide = useIsWide()
  const heading = title ?? (isWide ? null : label)

  return (
    <Flex
      // The note would cover the button that was just pressed.
      ref={isWide ? undefined : keepNoteAbove}
      {...CARD}
      as="section"
      role="region"
      aria-label={label}
      data-window={name}
      hidden={!isShown}
      display={isShown ? 'flex' : 'none'}
      direction="column"
      // What scrolls or sticks inside would cover the round corners.
      overflow="hidden"
      position="absolute"
      zIndex={10}
      {...(isWide
        ? {
            top: `${WINDOW_TOP}px`,
            [side]: `${EDGE}px`,
            w: `${WINDOW_WIDTH}px`,
            maxH: maxHeight ?? `calc(100% - ${WINDOW_TOP + EDGE}px)`,
            borderRadius: 'lg',
            boxShadow: 'floating',
          }
        : {
            left: 0,
            right: 0,
            bottom: `${PHONE_NAV_HEIGHT}px`,
            [isTall ? 'h' : 'maxH']: `${SHEET_SHARE * 100}%`,
            borderTopRadius: 'lg',
            borderInlineWidth: 0,
            borderBottomWidth: 0,
            boxShadow: 'floating',
          })}
      css={TOUCH_SHEET}
      onKeyDown={onClose && closeOnEscape(name, onClose)}
    >
      {heading ? (
        <Flex
          align="center"
          justify="space-between"
          flexShrink={0}
          pl={4}
          pr={1.5}
          pt={isWide ? 1.5 : 0.5}
        >
          <Heading fontSize="sm" lineHeight={1.3}>
            {heading}
          </Heading>
          {onClose ? (
            <IconButton
              size="sm"
              boxSize={{ base: 11, lg: 8 }}
              variant="ghost"
              aria-label={t('editor.windows.close', { window: heading })}
              title={t('editor.windows.close', { window: heading })}
              onClick={() => {
                onClose()
                focusOpener(name)
              }}
            >
              <Xmark width={16} height={16} aria-hidden="true" />
            </IconButton>
          ) : null}
        </Flex>
      ) : null}
      <Box
        flex="1"
        minH={0}
        overflowY="auto"
        overscrollBehavior="contain"
        scrollPaddingTop={`${stickyHeight}px`}
      >
        {children}
      </Box>
    </Flex>
  )
}
