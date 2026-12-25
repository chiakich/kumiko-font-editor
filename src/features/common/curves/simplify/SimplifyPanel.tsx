import {
  Box,
  Button,
  Flex,
  HStack,
  Slider,
  Stack,
  Text,
} from '@chakra-ui/react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { MOST_LEVEL } from '@/features/common/curves/simplify/simplifyLevel'
import type { SimplifyModel } from '@/features/common/curves/simplify/useSimplify'
import { useStableCallback } from '@/hooks/useStableCallback'

interface SimplifyPanelProps {
  model: SimplifyModel
  session: NonNullable<SimplifyModel['session']>
  onAccept: () => void
}

export function SimplifyPanel({
  model,
  session,
  onAccept,
}: SimplifyPanelProps) {
  const { t } = useTranslation()
  const panelRef = useRef<HTMLDivElement>(null)
  const { close, setLevel } = model
  const { level, result, simplifier, masters, otherLayers } = session
  const { before } = simplifier
  const after = result?.after ?? before

  useEffect(() => {
    let frame = 0
    // The thumb stays hidden, and cannot take the focus, until it is measured.
    const focus = (triesLeft: number) => {
      const thumb =
        panelRef.current?.querySelector<HTMLElement>('[role="slider"]')
      thumb?.focus({ preventScroll: true })
      if (document.activeElement !== thumb && triesLeft > 0) {
        frame = requestAnimationFrame(() => focus(triesLeft - 1))
      }
    }
    focus(10)
    panelRef.current?.scrollIntoView?.({ block: 'nearest' })
    return () => cancelAnimationFrame(frame)
  }, [])
  const handleKey = useStableCallback((event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    event.stopPropagation()
    close()
  })
  // Also from the canvas, where Escape would drop the selection.
  useEffect(() => {
    window.addEventListener('keydown', handleKey, true)
    return () => window.removeEventListener('keydown', handleKey, true)
  }, [handleKey])

  // Only the last place of a drag is worth drawing.
  const wantedRef = useRef<number | null>(null)
  const frameRef = useRef(0)
  const showSoon = (next: number) => {
    wantedRef.current = next
    frameRef.current ||= requestAnimationFrame(() => {
      frameRef.current = 0
      if (wantedRef.current !== null) setLevel(wantedRef.current)
      wantedRef.current = null
    })
  }
  useEffect(() => () => cancelAnimationFrame(frameRef.current), [])
  const accept = () => {
    // What is not drawn yet is not taken either.
    cancelAnimationFrame(frameRef.current)
    frameRef.current = 0
    wantedRef.current = null
    onAccept()
  }

  return (
    <Stack
      ref={panelRef}
      role="group"
      aria-label={t('curves.simplify')}
      gap={2}
      p={3}
      borderWidth="1px"
      borderColor="controlBorder"
      borderRadius="md"
    >
      <Flex align="baseline" justify="space-between" gap={2}>
        <Text fontSize="xs" fontWeight="700">
          {t('curves.simplify')}
        </Text>
        <Text
          role="status"
          fontSize="sm"
          fontWeight="700"
          fontVariantNumeric="tabular-nums"
          aria-label={t('curves.reduce.countLabel', { before, after })}
        >
          {t('curves.reduce.count', { before, after })}
        </Text>
      </Flex>
      <Box px={2}>
        <Slider.Root
          min={0}
          max={MOST_LEVEL}
          step={1}
          defaultValue={[level]}
          aria-label={[t('curves.reduce.level')]}
          getAriaValueText={({ value }) =>
            t('curves.reduce.levelValue', { value })
          }
          onValueChange={({ value }) => showSoon(value[0] ?? level)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              accept()
            }
          }}
        >
          <Slider.Control>
            <Slider.Track bg="muted">
              <Slider.Range bg="primary" />
            </Slider.Track>
            <Slider.Thumb
              index={0}
              boxSize={4}
              bg="white"
              border="1px solid"
              borderColor="foreground"
            />
          </Slider.Control>
        </Slider.Root>
      </Box>
      <Flex justify="space-between" fontSize="xs" color="mutedForeground">
        <Text>{t('curves.reduce.exact')}</Text>
        <Text>{t('curves.reduce.simple')}</Text>
      </Flex>
      <Text fontSize="xs" color="mutedForeground">
        {result
          ? t('curves.reduce.within', {
              units: Math.ceil(result.error * 10) / 10,
            })
          : t('curves.reduce.noneHere')}
      </Text>
      {masters ? (
        <Text fontSize="xs" color="mutedForeground">
          {t(`curves.reduce.masters.${masters}`, { count: otherLayers })}
        </Text>
      ) : null}
      <HStack gap={2}>
        <Button size="sm" variant="outline" flex="1" onClick={close}>
          {t('curves.reduce.cancel')}
        </Button>
        <Button size="sm" flex="1" disabled={!result} onClick={accept}>
          {t('curves.reduce.accept')}
        </Button>
      </HStack>
    </Stack>
  )
}
