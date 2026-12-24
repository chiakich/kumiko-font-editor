import {
  Box,
  Grid,
  HStack,
  IconButton,
  Input,
  Stack,
  Text,
} from '@chakra-ui/react'
import { Tooltip } from '@/components/ui/tooltip'
import { Lock, ScaleFrameEnlarge, ScaleFrameReduce } from 'iconoir-react'
import type { MouseEvent, ReactElement, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export type SkewAxis = 'x' | 'y'

interface TransformActionRowProps {
  label: string
  value: string
  unit: string
  isDisabled: boolean
  leftLabel: string
  rightLabel: string
  leftIcon: ReactElement
  rightIcon: ReactElement
  onChange: (value: string) => void
  onStep: (delta: number) => void
  onLeft: () => void
  onRight: () => void
  // Optional control rendered on the right of the label row (e.g. a toggle).
  headerRight?: ReactNode
}

interface ScaleActionGroupProps {
  scaleX: string
  scaleY: string
  isDisabled: boolean
  isScaleLocked: boolean
  onScaleXChange: (value: string) => void
  onScaleYChange: (value: string) => void
  onScaleXStep: (delta: number) => void
  onScaleYStep: (delta: number) => void
  onScaleXDown: () => void
  onScaleXUp: () => void
  onScaleYDown: () => void
  onScaleYUp: () => void
  onToggleLock: () => void
}

interface ScaleActionLineProps {
  label: string
  value: string
  isDisabled: boolean
  leftLabel: string
  rightLabel: string
  onChange: (value: string) => void
  onStep: (delta: number) => void
  onLeft: () => void
  onRight: () => void
}

export function TransformActionRow({
  label,
  value,
  unit,
  isDisabled,
  leftLabel,
  rightLabel,
  leftIcon,
  rightIcon,
  onChange,
  onStep,
  onLeft,
  onRight,
  headerRight,
}: TransformActionRowProps) {
  return (
    <Box>
      {headerRight ? (
        <HStack justify="space-between" mb={1}>
          <Text fontSize="xs" color="mutedForeground">
            {label}
          </Text>
          {headerRight}
        </HStack>
      ) : (
        <Text fontSize="xs" color="mutedForeground" mb={1}>
          {label}
        </Text>
      )}
      <Grid
        templateColumns="min-content 88px min-content"
        gap={1}
        justifyContent="center"
      >
        <Tooltip content={leftLabel}>
          <IconButton
            aria-label={leftLabel}
            size="sm"
            minW="32px"
            variant="outline"
            disabled={isDisabled}
            onClick={onLeft}
          >
            {leftIcon}
          </IconButton>
        </Tooltip>
        <ActionValueInput
          label={label}
          value={value}
          unit={unit}
          isDisabled={isDisabled}
          onChange={onChange}
          onStep={onStep}
        />
        <Tooltip content={rightLabel}>
          <IconButton
            aria-label={rightLabel}
            size="sm"
            minW="32px"
            variant="outline"
            disabled={isDisabled}
            onClick={onRight}
          >
            {rightIcon}
          </IconButton>
        </Tooltip>
      </Grid>
    </Box>
  )
}

export function ScaleActionGroup({
  scaleX,
  scaleY,
  isDisabled,
  isScaleLocked,
  onScaleXChange,
  onScaleYChange,
  onScaleXStep,
  onScaleYStep,
  onScaleXDown,
  onScaleXUp,
  onScaleYDown,
  onScaleYUp,
  onToggleLock,
}: ScaleActionGroupProps) {
  const { t } = useTranslation()

  const isScaleYDisabled = isDisabled || isScaleLocked

  return (
    <Box position="relative">
      <Stack gap={2}>
        <ScaleActionLine
          label={t('editor.scaleX')}
          value={scaleX}
          isDisabled={isDisabled}
          leftLabel={t('editor.scaleDownX')}
          rightLabel={t('editor.scaleUpX')}
          onChange={onScaleXChange}
          onStep={onScaleXStep}
          onLeft={onScaleXDown}
          onRight={onScaleXUp}
        />
        <ScaleActionLine
          label={t('editor.scaleY')}
          value={scaleY}
          isDisabled={isScaleYDisabled}
          leftLabel={t('editor.scaleDownY')}
          rightLabel={t('editor.scaleUpY')}
          onChange={onScaleYChange}
          onStep={onScaleYStep}
          onLeft={onScaleYDown}
          onRight={onScaleYUp}
        />
      </Stack>
      <Tooltip content={t('editor.lockProportions')}>
        <IconButton
          aria-label={t('editor.lockProportions')}
          aria-pressed={isScaleLocked}
          position="absolute"
          right="0"
          top="50%"
          size="sm"
          minW="32px"
          variant={isScaleLocked ? 'solid' : 'outline'}
          disabled={isDisabled}
          onClick={onToggleLock}
        >
          <Lock width={16} height={16} />
        </IconButton>
      </Tooltip>
    </Box>
  )
}

function ScaleActionLine({
  label,
  value,
  isDisabled,
  leftLabel,
  rightLabel,
  onChange,
  onStep,
  onLeft,
  onRight,
}: ScaleActionLineProps) {
  return (
    <Box>
      <Text fontSize="xs" color="mutedForeground" mb={1}>
        {label}
      </Text>
      <Grid
        templateColumns="min-content 88px min-content"
        gap={1}
        justifyContent="center"
      >
        <Tooltip content={leftLabel}>
          <IconButton
            aria-label={leftLabel}
            size="sm"
            minW="32px"
            variant="outline"
            disabled={isDisabled}
            onClick={onLeft}
          >
            <ScaleFrameReduce width={16} height={16} />
          </IconButton>
        </Tooltip>
        <ActionValueInput
          label={label}
          value={value}
          unit="%"
          isDisabled={isDisabled}
          onChange={onChange}
          onStep={onStep}
        />
        <Tooltip content={rightLabel}>
          <IconButton
            aria-label={rightLabel}
            size="sm"
            minW="32px"
            variant="outline"
            disabled={isDisabled}
            onClick={onRight}
          >
            <ScaleFrameEnlarge width={16} height={16} />
          </IconButton>
        </Tooltip>
      </Grid>
    </Box>
  )
}

function ActionValueInput({
  label,
  value,
  unit,
  isDisabled,
  onChange,
  onStep,
}: {
  label: string
  value: string
  unit: string
  isDisabled: boolean
  onChange: (value: string) => void
  onStep: (delta: number) => void
}) {
  const { t } = useTranslation()

  const handleStep = (direction: 1 | -1) => {
    onStep(direction)
  }

  return (
    <Box position="relative">
      <Input
        size="sm"
        type="text"
        aria-label={label}
        inputMode="decimal"
        textAlign="center"
        pr="42px"
        value={value}
        disabled={isDisabled}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.currentTarget.blur()
          }
        }}
      />
      <Text
        position="absolute"
        top="50%"
        right="25px"
        transform="translateY(-50%)"
        fontSize="10px"
        color="mutedForeground"
        pointerEvents="none"
      >
        {unit}
      </Text>
      <Box
        data-stepper=""
        position="absolute"
        top="1px"
        right="1px"
        bottom="1px"
        w="18px"
        display="grid"
        gridTemplateRows="1fr 1fr"
        borderLeft="1px solid"
        borderColor="muted"
        pointerEvents={isDisabled ? 'none' : 'auto'}
        opacity={isDisabled ? 0.35 : 1}
      >
        <Box
          aria-label={t('editor.incrementActionValue')}
          fontSize="7px"
          lineHeight="1"
          color="mutedForeground"
          borderTopRightRadius="3px"
          _hover={{ bg: 'muted', color: 'foreground' }}
          asChild
        >
          <button
            type="button"
            onMouseDown={(event: MouseEvent<HTMLButtonElement>) =>
              event.preventDefault()
            }
            onClick={() => handleStep(1)}
          >
            ▲
          </button>
        </Box>
        <Box
          aria-label={t('editor.decrementActionValue')}
          fontSize="7px"
          lineHeight="1"
          color="mutedForeground"
          borderBottomRightRadius="3px"
          _hover={{ bg: 'muted', color: 'foreground' }}
          asChild
        >
          <button
            type="button"
            onMouseDown={(event: MouseEvent<HTMLButtonElement>) =>
              event.preventDefault()
            }
            onClick={() => handleStep(-1)}
          >
            ▼
          </button>
        </Box>
      </Box>
    </Box>
  )
}

export function SkewIcon({
  axis,
  direction,
}: {
  axis: SkewAxis
  direction: 1 | -1
}) {
  const rotation = axis === 'y' ? 90 : 0
  const scale = direction === -1 ? -1 : 1

  return (
    <svg
      width="16"
      height="16"
      viewBox="0 1 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ transform: `rotate(${rotation}deg) scaleX(${scale})` }}
      aria-hidden="true"
    >
      <path d="M5.5 3.5h6l-3 9h-6l3-9Z" />
    </svg>
  )
}
