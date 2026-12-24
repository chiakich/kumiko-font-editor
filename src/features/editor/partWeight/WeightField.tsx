import { HStack, Input, Text } from '@chakra-ui/react'
import { useLayoutEffect, useRef, useState } from 'react'
import { MAX_WEIGHT, MIN_WEIGHT } from '@/features/editor/strokes/changeWeight'

interface WeightFieldProps {
  label: string
  name: string
  value: number
  isPending: boolean
  onShow: (value: number) => void
  // The value that is shown is final.
  onSettle: () => void
  onCancel: () => void
  onStepHistory: (step: 'undo' | 'redo') => void
}

const clamp = (value: number) =>
  Math.min(MAX_WEIGHT, Math.max(MIN_WEIGHT, Math.round(value)))

export function WeightField({
  label,
  name,
  value,
  isPending,
  onShow,
  onSettle,
  onCancel,
  onStepHistory,
}: WeightFieldProps) {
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

  return (
    <HStack gap={1}>
      <Text fontSize="xs" whiteSpace="nowrap">
        {label}
      </Text>
      <Input
        ref={input}
        size="xs"
        h={7}
        w={{ base: 10, md: 12 }}
        px={1}
        textAlign="center"
        fontFamily="mono"
        color="white"
        bg="whiteAlpha.100"
        borderColor="whiteAlpha.300"
        inputMode="numeric"
        aria-label={name}
        title={name}
        value={typed ?? String(shown)}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          const text = event.target.value
          setTyped(text)
          const next = Number.parseFloat(text)
          if (next >= MIN_WEIGHT) onShow(clamp(next))
          else onCancel()
        }}
        onBlur={() => {
          setTyped(null)
          onSettle()
        }}
        onKeyDown={(event) => {
          const { key, shiftKey } = event
          if (key === 'ArrowUp' || key === 'ArrowDown') {
            event.preventDefault()
            const from = Number.parseFloat(typed ?? '') || shown
            const step = (shiftKey ? 10 : 1) * (key === 'ArrowUp' ? 1 : -1)
            const next = clamp(from + step)
            setTyped(String(next))
            onShow(next)
          } else if (key === 'Enter') {
            event.currentTarget.blur()
          } else if (key === 'Escape') {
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
    </HStack>
  )
}
