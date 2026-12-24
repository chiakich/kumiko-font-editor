import { Button, chakra, HStack, Spinner, Text } from '@chakra-ui/react'
import { useMemo } from 'react'
import { getCharacterFont } from '@/design/typography'
import { useTranslation } from 'react-i18next'
import type { GlyphwikiPartBox } from '@/lib/glyph/glyphwikiComposition'

interface ComponentSearchSectionProps {
  components: string[]
  loading: boolean
  selectedComponent: string | null
  // Where each component sits inside the target character (200x200 canvas);
  // components may appear at several positions (e.g. 林 = 木 + 木).
  partBoxesByComponent?: Map<string, GlyphwikiPartBox[]>
  isMissing: (component: string) => boolean
  onSelectComponent: (component: string) => void
}

function PartPositionIndicator({
  boxes,
  isSelected,
}: {
  boxes: GlyphwikiPartBox[]
  isSelected: boolean
}) {
  return (
    <chakra.svg
      viewBox="0 0 200 200"
      width="14px"
      height="14px"
      flexShrink={0}
      aria-hidden
    >
      <rect
        x={4}
        y={4}
        width={192}
        height={192}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.35}
        strokeWidth={14}
      />
      {boxes.map((box, index) => (
        <rect
          key={index}
          x={box.x1}
          y={box.y1}
          width={Math.max(8, box.x2 - box.x1)}
          height={Math.max(8, box.y2 - box.y1)}
          fill="currentColor"
          fillOpacity={isSelected ? 0.9 : 0.55}
        />
      ))}
    </chakra.svg>
  )
}

export function ComponentSearchSection({
  components,
  loading,
  selectedComponent,
  partBoxesByComponent,
  isMissing,
  onSelectComponent,
}: ComponentSearchSectionProps) {
  const { t } = useTranslation()

  // Components with a known position come first; the rest are visually
  // de-emphasized since they can't be auto-placed.
  const orderedComponents = useMemo(() => {
    if (!partBoxesByComponent?.size) {
      return components
    }
    return [
      ...components.filter((component) => partBoxesByComponent.has(component)),
      ...components.filter((component) => !partBoxesByComponent.has(component)),
    ]
  }, [components, partBoxesByComponent])

  return (
    <HStack
      gap={1.5}
      flexWrap="wrap"
      role="group"
      aria-label={t('editor.decompositionComponents')}
    >
      {loading && components.length === 0 ? (
        <HStack gap={2}>
          <Spinner size="sm" color="primary" />
          <Text fontSize="sm" color="mutedForeground">
            {t('editor.analyzing')}
          </Text>
        </HStack>
      ) : orderedComponents.length > 0 ? (
        orderedComponents.map((component) => {
          const boxes = partBoxesByComponent?.get(component)
          const isSelected = component === selectedComponent
          return (
            <Button
              key={component}
              h={12}
              minW={12}
              px={2}
              flexDirection="column"
              gap={0.5}
              variant={isSelected ? 'solid' : 'outline'}
              borderColor={isSelected ? 'foreground' : undefined}
              aria-pressed={isSelected}
              opacity={boxes?.length || isSelected ? 1 : 0.55}
              onClick={() => onSelectComponent(component)}
            >
              <HStack as="span" gap={1}>
                {boxes?.length ? (
                  <PartPositionIndicator
                    boxes={boxes}
                    isSelected={isSelected}
                  />
                ) : null}
                <Text
                  as="span"
                  fontSize="lg"
                  lineHeight={1}
                  fontFamily={getCharacterFont(component, 'glyph')}
                >
                  {component}
                </Text>
              </HStack>
              {isMissing(component) ? (
                <Text as="span" fontSize="10px" lineHeight={1}>
                  {t('editor.parts.isMissing')}
                </Text>
              ) : null}
            </Button>
          )
        })
      ) : (
        <Text fontSize="sm" color="mutedForeground">
          {t('editor.noComponentsAvailable')}
        </Text>
      )}
    </HStack>
  )
}
