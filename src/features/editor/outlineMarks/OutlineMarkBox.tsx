import { Box, Button, CloseButton, HStack, Stack, Text } from '@chakra-ui/react'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { dismissFault } from '@/features/common/qualityCheck/hooks/useQualityDismissals'
import { openMark } from '@/features/common/qualityCheck/outlineMarksStore'
import type { placeCommentBox } from '@/features/editor/comments/commentPlaces'
import { describeFault } from '@/features/editor/outlineMarks/faultMessages'
import { useKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { planGlyphFix, touchesLocked } from '@/lib/qualityCheck/glyphFaults'
import type { OutlineFault } from '@/lib/qualityCheck/outlineFaults'
import { useStore } from '@/store'
import { pickLayerLocks, useContourLocks } from '@/store/contourLocks'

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
  const isOnlyHere = !useKeepsMastersAlike()
  const fontData = useStore((state) => state.fontData)
  const plan = useMemo(
    () =>
      planGlyphFix(fontData, fontData?.glyphs[glyphId], fault, { isOnlyHere }),
    [fault, fontData, glyphId, isOnlyHere]
  )
  const allLocks = useContourLocks()
  const locks = useStore((state) => pickLayerLocks(allLocks, state, glyphId))
  const isLocked = plan !== null && touchesLocked(plan, locks)
  const canFix = plan !== null && !isLocked
  const { title, text, hint } = describeFault(t, fault, canFix)
  const { elsewhere } = fault

  useLayoutEffect(() => {
    const box = boxRef.current
    const opener = document.activeElement
    if (isFromList) box?.focus()
    return () => {
      const focused = document.activeElement
      if (!focused || !box?.contains(focused)) return
      // Nothing had it before a mark was pressed.
      if (opener === document.body && !focused.matches(':focus-visible')) return
      // The row that opened it is gone too once the problem is.
      queueMicrotask(() => {
        const places = [
          opener,
          ...document.querySelectorAll('[data-outline-mark-row]'),
          document.querySelector('[data-quality-card]'),
          document.querySelector('[role="tab"][aria-selected="true"]'),
        ]
        for (const place of places) {
          if (place instanceof HTMLElement && place.isConnected) place.focus()
          if (document.activeElement !== document.body) return
        }
      })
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
        <Text color="mutedForeground" _empty={{ display: 'none' }}>
          {isLocked ? t('editor.outlineMarks.locked') : hint}
        </Text>
      </Stack>
      <HStack gap={2} mt={3} _empty={{ display: 'none' }}>
        {elsewhere ? (
          <Button
            size="xs"
            onClick={() => {
              useStore.getState().setActiveMasterId(elsewhere.masterId)
              openMark({ glyphId, faultId: elsewhere.faultId, from: 'list' })
            }}
          >
            {t('editor.outlineMarks.elsewhere.go', {
              name: elsewhere.masterName,
            })}
          </Button>
        ) : null}
        {canFix ? (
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
