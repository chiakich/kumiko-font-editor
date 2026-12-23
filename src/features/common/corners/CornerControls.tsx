import {
  Box,
  Button,
  Heading,
  HStack,
  Input,
  Slider,
  Stack,
  Text,
} from '@chakra-ui/react'
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Switch } from '@/components/ui/switch'
import { Tooltip } from '@/components/ui/tooltip'
import type { CornerOffer } from '@/features/common/corners/cornerRounding'

const LARGEST_SHARE = 0.12

interface CornerControlsProps {
  scope: string
  radius: number
  offer: CornerOffer
  unitsPerEm: number
  isMeasuring: boolean
  // Null hides the switch.
  innerRadius: number | null
  isDisabled: boolean
  status: ReactNode
  busy?: 'round' | 'sharpen' | null
  onShow: (radius: number) => void
  // Undo can take the preview away in the middle of a drag.
  isShown?: () => boolean
  onStepHistory: (step: 'undo' | 'redo') => void
  // The value that is shown is final.
  onSettle: () => void
  onSet: (radius: number) => void
  onCancel: () => void
  onRoundsInnerChange: (value: boolean) => void
  onRound: () => void
  onSharpen: () => void
}

export function CornerControls({
  scope,
  radius,
  offer,
  unitsPerEm,
  isMeasuring,
  innerRadius,
  isDisabled,
  status,
  busy = null,
  onShow,
  isShown,
  onStepHistory,
  onSettle,
  onSet,
  onCancel,
  onRoundsInnerChange,
  onRound,
  onSharpen,
}: CornerControlsProps) {
  const { t } = useTranslation()
  const [typed, setTyped] = useState<string | null>(null)
  const dragRef = useRef<'none' | 'begun' | 'shown' | 'ended'>('none')
  const { usual, measure } = offer
  const largest = Math.round(
    Math.max(unitsPerEm * LARGEST_SHARE, (usual ?? 0) * 1.5, offer.radius)
  )

  const clamp = (value: number) => Math.min(Math.max(0, value), unitsPerEm / 2)
  const readTyped = (text: string) => {
    const value = Number.parseFloat(text)
    return Number.isFinite(value) ? clamp(value) : null
  }
  const cancel = () => {
    setTyped(null)
    onCancel()
  }

  return (
    <Box p={4} bg="card" borderRadius="sm">
      <HStack justify="space-between" mb={3}>
        <Heading size="sm" color="foreground">
          {t('corners.title')}
        </Heading>
        <Text fontSize="xs" color="mutedForeground">
          {scope}
        </Text>
      </HStack>
      <Stack gap={3}>
        <Box>
          <HStack gap={3}>
            <Slider.Root
              flex="1"
              min={0}
              max={largest}
              step={1}
              value={[Math.min(radius, largest)]}
              disabled={isDisabled}
              aria-label={[t('corners.radius')]}
              onPointerDownCapture={() => {
                dragRef.current = 'begun'
              }}
              onPointerCancel={() => {
                dragRef.current = 'none'
                cancel()
              }}
              onValueChange={({ value }) => {
                if (dragRef.current === 'shown' && isShown?.() === false) {
                  dragRef.current = 'ended'
                }
                if (dragRef.current === 'ended') return
                if (dragRef.current === 'begun') dragRef.current = 'shown'
                setTyped(null)
                onShow(value[0] ?? radius)
              }}
              onValueChangeEnd={() => {
                // With the keys, it is final when the focus leaves.
                if (dragRef.current === 'shown') onSettle()
                dragRef.current = 'none'
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') onSettle()
                if (event.key === 'Escape') {
                  if (dragRef.current !== 'none') dragRef.current = 'ended'
                  cancel()
                }
              }}
              onBlur={() => {
                if (dragRef.current === 'none') onSettle()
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
            <Input
              size="sm"
              w="64px"
              flexShrink={0}
              textAlign="center"
              inputMode="numeric"
              aria-label={t('corners.radius')}
              value={typed ?? String(radius)}
              disabled={isDisabled}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => {
                const text = event.target.value
                const value = readTyped(text)
                setTyped(text)
                if (value === null) onCancel()
                else onShow(value)
              }}
              onKeyDown={(event) => {
                const step =
                  event.key === 'ArrowUp'
                    ? 1
                    : event.key === 'ArrowDown'
                      ? -1
                      : 0
                if (step !== 0) {
                  event.preventDefault()
                  setTyped(null)
                  onShow(clamp(radius + step * (event.shiftKey ? 10 : 1)))
                }
                if (event.key === 'Enter') {
                  const input = event.currentTarget
                  setTyped(null)
                  onSettle()
                  requestAnimationFrame(() => input.select())
                }
                if (event.key === 'Escape') cancel()
                if (
                  (event.metaKey || event.ctrlKey) &&
                  event.key.toLowerCase() === 'z'
                ) {
                  if (!event.shiftKey && isShown?.()) {
                    event.preventDefault()
                    cancel()
                  } else if (typed === null) {
                    event.preventDefault()
                    onStepHistory(event.shiftKey ? 'redo' : 'undo')
                  }
                }
              }}
              onBlur={() => {
                setTyped(null)
                onSettle()
              }}
            />
          </HStack>
          {isMeasuring ? (
            <Text fontSize="xs" color="mutedForeground" mt={1}>
              {t('corners.measuring')}
            </Text>
          ) : usual !== null && usual !== radius ? (
            <Button
              size="xs"
              variant="plain"
              px={0}
              h="auto"
              minH={6}
              mt={1}
              color="foreground"
              textDecoration="underline"
              disabled={isDisabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setTyped(null)
                onSet(usual)
              }}
            >
              {t('corners.useUsual', { radius: usual })}
            </Button>
          ) : (
            <Text fontSize="xs" color="mutedForeground" mt={1}>
              {usual !== null
                ? t(
                    measure?.hasRoundEnds
                      ? 'corners.usualRoundEnds'
                      : 'corners.usual',
                    { radius: usual }
                  )
                : t(measure ? 'corners.sharpFont' : 'corners.unknownFont')}
            </Text>
          )}
        </Box>
        {innerRadius !== null ? (
          <Tooltip
            content={t('corners.innerHint')}
            positioning={{ placement: 'left' }}
          >
            <HStack justify="space-between" gap={3}>
              <Text fontSize="xs">
                {Math.round(innerRadius) === Math.round(radius)
                  ? t('corners.inner')
                  : t('corners.innerRadius', {
                      radius: Math.round(innerRadius),
                    })}
              </Text>
              <Switch
                size="sm"
                checked={offer.roundsInner}
                disabled={isDisabled}
                onCheckedChange={({ checked }) => onRoundsInnerChange(checked)}
                aria-label={t('corners.inner')}
              />
            </HStack>
          </Tooltip>
        ) : null}
        <HStack gap={2}>
          {(['round', 'sharpen'] as const).map((command) => (
            <Tooltip
              key={command}
              content={t(`corners.${command}Hint`)}
              // To the left it would cover the other button.
              positioning={{ placement: 'top' }}
            >
              <Button
                size="sm"
                flex="1"
                minW={0}
                px={2}
                variant={command === 'round' ? 'solid' : 'outline'}
                loading={busy === command}
                disabled={isDisabled}
                // Leaving the field would set the value a first time.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setTyped(null)
                  if (command === 'round') onRound()
                  else onSharpen()
                }}
              >
                {t(`corners.${command}`)}
              </Button>
            </Tooltip>
          ))}
        </HStack>
        <Text
          role="status"
          fontSize="xs"
          color="mutedForeground"
          display={status ? undefined : 'none'}
        >
          {status}
        </Text>
      </Stack>
    </Box>
  )
}
