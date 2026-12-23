import { HStack, Input, Text } from '@chakra-ui/react'
import { useState } from 'react'

interface StrokeNumberProps {
  label: string
  name: string
  unit?: string
  // Null when the selected strokes differ.
  value: number | null
  min: number
  max: number
  onChange: (value: number) => void
}

export function StrokeNumber({
  label,
  name,
  unit,
  value,
  min,
  max,
  onChange,
}: StrokeNumberProps) {
  const [draft, setDraft] = useState<string | null>(null)

  const save = (next: number) => {
    const rounded = Math.min(max, Math.max(min, Math.round(next)))
    if (rounded !== value) onChange(rounded)
  }
  const saveDraft = () => {
    const typed = Number.parseFloat(draft ?? '')
    setDraft(null)
    if (Number.isFinite(typed)) save(typed)
  }

  return (
    <HStack gap={1}>
      <Text color="whiteAlpha.800" fontSize="xs" whiteSpace="nowrap">
        {label}
      </Text>
      <Input
        size="xs"
        h={8}
        w={12}
        px={1}
        textAlign="center"
        fontFamily="mono"
        color="white"
        bg="whiteAlpha.100"
        borderColor="whiteAlpha.300"
        type="text"
        inputMode="numeric"
        aria-label={name}
        title={name}
        placeholder="–"
        value={draft ?? (value === null ? '' : String(Math.round(value)))}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={saveDraft}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.currentTarget.blur()
          } else if (event.key === 'Escape') {
            setDraft(null)
          } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault()
            const typed = Number.parseFloat(draft ?? '')
            const from = Number.isFinite(typed) ? typed : (value ?? min)
            const step = event.shiftKey ? 10 : 1
            setDraft(null)
            save(event.key === 'ArrowUp' ? from + step : from - step)
          }
        }}
      />
      {unit ? (
        <Text color="whiteAlpha.800" fontSize="xs">
          {unit}
        </Text>
      ) : null}
    </HStack>
  )
}
