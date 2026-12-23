import {
  Badge,
  Box,
  HStack,
  Heading,
  Slider,
  Text,
  VStack,
} from '@chakra-ui/react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  isInterpolatedGlyphLocation,
  toDesignAxes,
  toUserValue,
} from '@/font/designspaceLocation'
import { useStore } from '@/store'
import {
  formatAxisDisplayValue,
  getAxisPercent,
  getAxisSourceMarkers,
  getAxisStep,
  getAxisValue,
  isAxisMarkerActive,
  snapDesignspaceLocation,
} from '@/features/editor/canvas/workspace/utils/designspaceAxisSnapping'

export function DesignspaceLocationControl() {
  const { t } = useTranslation()
  const axes = useStore((state) => state.fontData?.axes?.axes)
  const fontData = useStore((state) => state.fontData)
  const sources = useStore((state) => state.fontData?.sources)
  const activeMasterId = useStore((state) => state.activeMasterId)
  const editLocation = useStore((state) => state.editLocation)
  const selectedGlyphId = useStore((state) => state.selectedGlyphId)
  const setEditLocation = useStore((state) => state.setEditLocation)
  const setDesignspaceScrubbing = useStore(
    (state) => state.setDesignspaceScrubbing
  )

  const axisList = useMemo(() => toDesignAxes(axes ?? []), [axes])
  const sourceCount = Object.keys(sources ?? {}).length

  if (axisList.length === 0 || sourceCount <= 1) {
    return null
  }

  const selectedGlyph = selectedGlyphId
    ? fontData?.glyphs[selectedGlyphId]
    : null
  const isInstancePreview =
    activeMasterId === null ||
    isInterpolatedGlyphLocation(fontData, selectedGlyph, editLocation)

  return (
    <Box
      minW={0}
      px={3}
      py={2}
      borderRadius="sm"
      bg="card"
      border="1px solid"
      borderColor="transparent"
      color="foreground"
    >
      <VStack gap={2} align="stretch">
        <HStack justify="space-between" gap={2}>
          <Heading size="sm" textTransform="uppercase" color="foreground">
            {t('editor.designspace')}
          </Heading>
          {isInstancePreview ? (
            <Badge colorPalette="cyan" fontSize="2xs">
              {t('editor.instancePreview')}
            </Badge>
          ) : null}
        </HStack>
        {axisList.map((axis, index) => {
          const sourceMarkers = getAxisSourceMarkers(axis, sources)
          const value = getAxisValue(axis, editLocation)
          const userValue = toUserValue(axes![index], value)
          const formattedValue = formatAxisDisplayValue(axes![index], userValue)
          const preciseValue = String(userValue)
          const hasActiveMarker = sourceMarkers.some((marker) =>
            isAxisMarkerActive(axis, marker.value, value)
          )
          return (
            <HStack key={axis.name} gap={3} align="center">
              <Text
                w="72px"
                minW={0}
                fontSize="xs"
                fontWeight="700"
                lineClamp={1}
              >
                {axis.label || axis.name}
              </Text>
              <Slider.Root
                flex="1"
                min={axis.minValue}
                max={axis.maxValue}
                step={getAxisStep(axis)}
                value={[value]}
                aria-label={[axis.label || axis.name]}
                onPointerDown={() => setDesignspaceScrubbing(true)}
                onPointerCancel={() => setDesignspaceScrubbing(false)}
                onValueChange={(details) =>
                  setEditLocation(
                    snapDesignspaceLocation({
                      axes: axisList,
                      axis,
                      location: editLocation,
                      sources,
                      value: details.value[0] ?? value,
                    })
                  )
                }
                onValueChangeEnd={(details) => {
                  setEditLocation(
                    snapDesignspaceLocation({
                      axes: axisList,
                      axis,
                      location: editLocation,
                      sources,
                      value: details.value[0] ?? value,
                    })
                  )
                  setDesignspaceScrubbing(false)
                }}
                onBlur={() => setDesignspaceScrubbing(false)}
              >
                <Slider.Control>
                  <Slider.Track bg="muted" position="relative">
                    <Slider.Range bg="primary" />
                    {sourceMarkers.map((marker) => {
                      const isActive = isAxisMarkerActive(
                        axis,
                        marker.value,
                        value
                      )
                      return (
                        <Box
                          key={`${axis.name}-${marker.value}`}
                          aria-hidden="true"
                          position="absolute"
                          left={`${getAxisPercent(axis, marker.value)}%`}
                          top="50%"
                          transform="translate(-50%, -50%)"
                          w={isActive ? '3px' : '2px'}
                          h={isActive ? '16px' : '10px'}
                          borderRadius="full"
                          bg={isActive ? 'foreground' : 'blackAlpha.500'}
                          boxShadow={
                            isActive
                              ? '0 0 0 3px var(--chakra-colors-yellow-200)'
                              : 'none'
                          }
                          pointerEvents="none"
                          zIndex={2}
                        />
                      )
                    })}
                  </Slider.Track>
                  <Slider.Thumb
                    index={0}
                    boxSize={3}
                    bg={hasActiveMarker ? 'primary' : 'white'}
                    border="1px solid"
                    borderColor={
                      hasActiveMarker ? 'foreground' : 'blackAlpha.300'
                    }
                  />
                </Slider.Control>
              </Slider.Root>
              <Text
                w="48px"
                flexShrink={0}
                textAlign="right"
                fontSize="xs"
                fontFamily="mono"
                title={
                  formattedValue === preciseValue ? undefined : preciseValue
                }
              >
                {formattedValue}
              </Text>
            </HStack>
          )
        })}
      </VStack>
    </Box>
  )
}
