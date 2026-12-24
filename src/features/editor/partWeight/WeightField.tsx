import { Box, HStack, IconButton, Input, Text } from '@chakra-ui/react'
import { Minus, Plus } from 'iconoir-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { MIN_WEIGHT } from '@/features/editor/strokes/changeWeight'

interface WeightFieldProps {
  label: string
  name: string
  value: number
  isPending: boolean
  onShow: (value: number) => void
  // The value that is shown is final.
  onSettle: () => void
  onCancel: () => void
  // For a number that no stroke can have.
  onRefuse: () => void
  onStepHistory: (step: 'undo' | 'redo') => void
}

const clamp = (value: number) => Math.max(MIN_WEIGHT, Math.round(value))

// Chinese input methods also give full-width digits.
const parse = (text: string) => Number.parseFloat(text.normalize('NFKC'))

export function WeightField({
  label,
  name,
  value,
  isPending,
  onShow,
  onSettle,
  onCancel,
  onRefuse,
  onStepHistory,
}: WeightFieldProps) {
  const { t } = useTranslation()
  const [typed, setTyped] = useState<string | null>(null)
  const shown = Math.round(value)
  const input = useRef<HTMLInputElement>(null)

  // Typing replaces the number again after Escape.
  useLayoutEffect(() => {
    if (typed === null && document.activeElement === input.current) {
      input.current?.select()
    }
  }, [typed])

  const cancel = () => {
    setTyped(null)
    onCancel()
  }

  const step = (from: number, by: number) => {
    const next = clamp(from + by)
    flushSync(() => {
      setTyped(null)
      onShow(next)
    })
    onSettle()
  }
  const button = (direction: 1 | -1) => {
    const Icon = direction > 0 ? Plus : Minus
    const action = `${name} – ${t(direction > 0 ? 'editor.embolden' : 'editor.thin')}`
    return (
      <IconButton
        size="sm"
        minW={8}
        variant="outline"
        flexShrink={0}
        aria-label={action}
        title={action}
        // The field keeps the focus, and is not set before.
        onMouseDown={(event) => event.preventDefault()}
        onClick={({ shiftKey }) =>
          step(parse(typed ?? '') || shown, direction * (shiftKey ? 10 : 1))
        }
      >
        <Icon width={16} height={16} aria-hidden="true" />
      </IconButton>
    )
  }

  return (
    <Box minW={0}>
      <Text fontSize="xs" color="mutedForeground" mb={1}>
        {label}
      </Text>
      <HStack gap={1}>
        {button(-1)}
        <Input
          ref={input}
          size="sm"
          minW={0}
          flex="1"
          px={1}
          textAlign="center"
          fontFamily="mono"
          enterKeyHint="done"
          inputMode="numeric"
          aria-label={name}
          title={name}
          value={typed ?? String(shown)}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            const text = event.target.value
            setTyped(text)
            const next = parse(text)
            if (next >= MIN_WEIGHT) onShow(clamp(next))
            else onCancel()
          }}
          onBlur={() => {
            setTyped(null)
            // Told only now, as it can be the start of a longer number.
            if (parse(typed ?? '') < MIN_WEIGHT) onRefuse()
            else onSettle()
          }}
          onKeyDown={(event) => {
            const { key, shiftKey } = event
            // Enter and Escape belong to the input method.
            if (event.nativeEvent.isComposing) return
            if (key === 'ArrowUp' || key === 'ArrowDown') {
              event.preventDefault()
              const from = parse(typed ?? '') || shown
              const by = (shiftKey ? 10 : 1) * (key === 'ArrowUp' ? 1 : -1)
              const next = clamp(from + by)
              setTyped(String(next))
              onShow(next)
            } else if (key === 'Enter') {
              event.currentTarget.blur()
            } else if (key === 'Escape') {
              // A sheet stays open for it.
              event.preventDefault()
              if (typed === null) event.currentTarget.blur()
              else cancel()
            } else if (
              (event.metaKey || event.ctrlKey) &&
              ['z', 'y'].includes(key.toLowerCase())
            ) {
              const isRedo = shiftKey || key.toLowerCase() === 'y'
              event.preventDefault()
              if (typed !== null || isPending) {
                if (!isRedo) cancel()
              } else {
                onStepHistory(isRedo ? 'redo' : 'undo')
              }
            }
          }}
        />
        {button(1)}
      </HStack>
    </Box>
  )
}
