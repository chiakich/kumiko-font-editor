import { Box, Button, CloseButton, HStack, Stack, Text } from '@chakra-ui/react'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { dismissFault } from '@/features/common/qualityCheck/hooks/useQualityDismissals'
import { openMark } from '@/features/common/qualityCheck/outlineMarksStore'
import type { placeCommentBox } from '@/features/editor/comments/commentPlaces'
import { describeFault } from '@/features/editor/outlineMarks/faultMessages'
import type { OutlineFault } from '@/lib/qualityCheck/outlineFaults'
import { useStore } from '@/store'

interface OutlineMarkBoxProps {
  glyphId: string
  fault: OutlineFault
  isFromList: boolean
  place: ReturnType<typeof placeCommentBox>
}

const close = () => openMark(null)

export function OutlineMarkBox({
  glyphId,
  fault,
  isFromList,
  place,
}: OutlineMarkBoxProps) {
  const { t } = useTranslation()
  const boxRef = useRef<HTMLDivElement>(null)
  const { title, text, hint } = describeFault(t, fault)

  useLayoutEffect(() => {
    const box = boxRef.current
    const opener = document.activeElement
    if (isFromList) box?.focus()
    return () => {
      if (
        opener instanceof HTMLElement &&
        box?.contains(document.activeElement)
      ) {
        opener.focus()
      }
    }
  }, [isFromList])

  // A click on a mark leaves the focus on the page, for the shortcuts.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && document.activeElement === document.body) {
        // The selection behind it stays.
        event.stopPropagation()
        close()
      }
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [])

  return (
    <Box
      ref={boxRef}
      role="dialog"
      aria-label={title}
      tabIndex={-1}
      position="absolute"
      {...place}
      zIndex={15}
      p={3}
      overflowY="auto"
      overscrollBehavior="contain"
      bg="card"
      color="foreground"
      border="1px solid"
      borderColor="controlBorder"
      borderRadius="sm"
      boxShadow="0 10px 30px rgba(15, 23, 42, 0.18)"
      outline="none"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          close()
        }
      }}
    >
      <HStack gap={1} mb={1}>
        <Text flex="1" minW={0} fontSize="sm" fontWeight="800">
          {title}
        </Text>
        <CloseButton size="xs" aria-label={t('common.close')} onClick={close} />
      </HStack>
      <Stack gap={1} fontSize="sm">
        <Text>{text}</Text>
        <Text color="mutedForeground">{hint}</Text>
      </Stack>
      <HStack gap={2} mt={3} _empty={{ display: 'none' }}>
        {fault.canFix ? (
          <Button
            size="xs"
            onClick={() => {
              useStore.getState().fixOutlineFault(glyphId, fault.id)
              close()
            }}
          >
            {t('editor.outlineMarks.fixIt')}
          </Button>
        ) : null}
        {fault.isBlocking ? null : (
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              dismissFault(glyphId, fault)
              close()
            }}
          >
            {t('editor.outlineMarks.dismiss')}
          </Button>
        )}
      </HStack>
    </Box>
  )
}
