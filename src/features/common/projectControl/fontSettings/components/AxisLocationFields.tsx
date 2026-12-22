import { useState } from 'react'
import { Box, Field, HStack, SimpleGrid, Slider, Text } from '@chakra-ui/react'
import type { FontAxis } from '@/domain'
import { toDesignAxes, toUserValue } from '@/font/designspaceLocation'
import { NumberField } from '@/features/common/projectControl/fontSettings/components/fields'
import { parseNumber } from '@/features/common/projectControl/fontSettings/utils/model'
import { useTranslation } from 'react-i18next'

const axisStep = (axis: FontAxis) => {
  const range = Math.abs(axis.maxValue - axis.minValue)
  return range > 0 && range <= 4 ? 0.01 : 1
}

interface AxisLocationFieldProps {
  axis: FontAxis
  value: number
  userValue: number
  onChange: (value: number) => void
}

// A slider + numeric entry for one axis, warning when the value falls outside
// the axis range (the variable-font build silently drops out-of-range instances).
function AxisLocationField({
  axis,
  value,
  userValue,
  onChange,
}: AxisLocationFieldProps) {
  const { t } = useTranslation()
  // Kept while typing, so a number can be cleared and typed again.
  const [text, setText] = useState<string | null>(null)
  const min = Math.min(axis.minValue, axis.maxValue)
  const max = Math.max(axis.minValue, axis.maxValue)
  const outOfRange = value < min || value > max
  const sliderValue = Math.min(max, Math.max(min, value))
  return (
    <Field.Root>
      <HStack justify="space-between" align="baseline" w="full">
        <Field.Label textStyle="label">{axis.label || axis.name}</Field.Label>
        <Text
          fontSize="xs"
          fontFamily="mono"
          color={outOfRange ? 'red.500' : 'mutedForeground'}
        >
          {value}
          {userValue === value ? null : ` = ${axis.tag} ${userValue}`}
        </Text>
      </HStack>
      <HStack gap={3} align="center" w="full">
        <Slider.Root
          flex="1"
          min={min}
          max={max}
          step={axisStep(axis)}
          value={[sliderValue]}
          aria-label={[axis.label || axis.name]}
          onValueChange={(details) => {
            setText(null)
            onChange(details.value[0] ?? value)
          }}
        >
          <Slider.Control>
            <Slider.Track bg="muted">
              <Slider.Range bg="primary" />
            </Slider.Track>
            <Slider.Thumb index={0} boxSize={3} />
          </Slider.Control>
        </Slider.Root>
        <Box w="88px" flexShrink={0}>
          <NumberField
            label=""
            value={text ?? value}
            onBlur={() => setText(null)}
            onChange={(next) => {
              setText(next)
              onChange(parseNumber(next) ?? axis.defaultValue)
            }}
          />
        </Box>
      </HStack>
      {outOfRange ? (
        <Text fontSize="xs" color="red.500" mt={1}>
          {t('projectControl.axisRangeWarning', {
            min,
            max,
            defaultValue: `${min}–${max}`,
          })}
        </Text>
      ) : null}
    </Field.Root>
  )
}

interface AxisLocationFieldsProps {
  axes: FontAxis[]
  location: Record<string, number>
  onChange: (location: Record<string, number>) => void
}

export function AxisLocationFields({
  axes,
  location,
  onChange,
}: AxisLocationFieldsProps) {
  return (
    <SimpleGrid columns={{ base: 1, lg: 2 }} gap={3}>
      {toDesignAxes(axes).map((axis, index) => {
        const value = location[axis.name] ?? axis.defaultValue
        return (
          <AxisLocationField
            key={index}
            axis={axis}
            value={value}
            userValue={toUserValue(axes[index], value)}
            onChange={(next) => onChange({ ...location, [axis.name]: next })}
          />
        )
      })}
    </SimpleGrid>
  )
}
