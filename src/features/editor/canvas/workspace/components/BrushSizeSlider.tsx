import { Box, Slider } from '@chakra-ui/react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  holdBrushNib,
  releaseBrushNib,
} from '@/features/editor/strokes/brushNib'
import {
  BRUSH_SIZES,
  findSizeStep,
  moveBrushSize,
  readBrushSize,
  resizeBrush,
} from '@/features/editor/strokes/brushSize'
import type { StrokeWeight } from '@/lib/strokes/strokeDefaults'

interface BrushSizeSliderProps {
  weight: StrokeWeight
  usual: StrokeWeight
  onChange: (weight: StrokeWeight) => void
}

// As thin and thick as the strokes that come out of it.
const WEDGE = 'polygon(0 44%, 100% 8%, 100% 92%, 0 56%)'

export function BrushSizeSlider({
  weight,
  usual,
  onChange,
}: BrushSizeSliderProps) {
  const { t } = useTranslation()
  const fromRef = useRef<StrokeWeight | null>(null)
  const size = readBrushSize(weight, usual)

  // The end of a drag that the system takes away is told to nobody else.
  const hold = () => {
    fromRef.current = weight
    holdBrushNib('middle')
    const release = () => {
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      fromRef.current = null
      releaseBrushNib()
    }
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
  }

  return (
    <Slider.Root
      w={{ base: '132px', md: '128px' }}
      min={0}
      max={BRUSH_SIZES.length - 1}
      step={1}
      value={[findSizeStep(size)]}
      aria-label={[t('editor.brushSize')]}
      getAriaValueText={() => `${Math.round(size)}%`}
      title={t('editor.brushSizeHint')}
      onPointerDownCapture={hold}
      onValueChange={({ value }) => {
        const step = value[0]!
        onChange(
          fromRef.current
            ? resizeBrush(fromRef.current, usual, BRUSH_SIZES[step]!)
            : moveBrushSize(weight, usual, step)
        )
      }}
    >
      <Slider.Control h={{ base: 11, lg: 7 }}>
        <Slider.Track
          h="16px"
          bg="whiteAlpha.500"
          borderRadius={0}
          clipPath={WEDGE}
        />
        <Box
          position="absolute"
          left="50%"
          top="50%"
          w="2px"
          h="20px"
          transform="translate(-50%, -50%)"
          bg="whiteAlpha.800"
          pointerEvents="none"
          aria-hidden="true"
        />
        <Slider.Thumb
          index={0}
          boxSize={{ base: 5, lg: 4 }}
          bg="white"
          border="2px solid"
          borderColor="black"
        />
      </Slider.Control>
    </Slider.Root>
  )
}
