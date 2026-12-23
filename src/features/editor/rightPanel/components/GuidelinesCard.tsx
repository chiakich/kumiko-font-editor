import {
  Box,
  Button,
  HStack,
  Heading,
  IconButton,
  Menu,
  Portal,
  Stack,
  Text,
} from '@chakra-ui/react'
import { EyeClosed, EyeSolid } from 'iconoir-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip } from '@/components/ui/tooltip'
import {
  isSameGuideline,
  type GlyphGuideline,
  type GlyphLayerData,
  type GuidelineScope,
} from '@/domain'
import { GuidelineRow } from '@/features/editor/rightPanel/components/GuidelineRow'
import { findSourceIdAtLocation } from '@/font/designspaceLocation'
import { findGuidelineSource } from '@/font/fontGuidelines'
import { useStore } from '@/store'

const DIRECTIONS = [
  { angle: 0, labelKey: 'editor.guidelineHorizontal' },
  { angle: 90, labelKey: 'editor.guidelineVertical' },
  { angle: 45, labelKey: 'editor.guidelineAngled' },
]

interface GuidelinesCardProps {
  glyphId: string
  layer: GlyphLayerData | null
  isReadOnly: boolean
}

export function GuidelinesCard({
  glyphId,
  layer,
  isReadOnly,
}: GuidelinesCardProps) {
  const { t } = useTranslation()
  const isShown = useStore((state) => state.showGuidelines)
  const setShowGuidelines = useStore((state) => state.setShowGuidelines)
  const selected = useStore((state) => state.selectedGuideline)
  const requestGuideline = useStore((state) => state.requestGuideline)
  const source = useStore((state) =>
    state.fontData
      ? findGuidelineSource(
          state.fontData,
          layer,
          findSourceIdAtLocation(
            state.fontData,
            state.editLocation,
            state.activeMasterId
          )
        )
      : null
  )
  const hasManyMasters = useStore(
    (state) => Object.keys(state.fontData?.sources ?? {}).length > 1
  )
  const lineMetrics = useStore(
    (state) => state.fontData?.lineMetricsHorizontalLayout
  )

  const cardRef = useRef<HTMLDivElement>(null)
  // A guide picked on the canvas can have its fields below the fold.
  useEffect(() => {
    if (!selected) return
    cardRef.current
      ?.querySelector('[data-guideline][data-selected]')
      ?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const add = (scope: GuidelineScope, angle: number) => {
    const top = lineMetrics?.ascender?.value ?? 800
    const bottom = lineMetrics?.descender?.value ?? -200
    if (!isShown) setShowGuidelines(true)
    requestGuideline({
      glyphId,
      scope,
      angle,
      body: {
        xMin: 0,
        yMin: bottom,
        xMax: layer?.metrics.width ?? 1000,
        yMax: top,
      },
      guides: [...(source?.guidelines ?? []), ...(layer?.guidelines ?? [])],
    })
  }

  const renderSection = (
    scope: GuidelineScope,
    label: string,
    owner: { id: string; guidelines?: GlyphGuideline[] } | null
  ) => (
    <Box>
      <HStack justify="space-between" mb={1}>
        <Text fontSize="xs" color="mutedForeground" lineClamp={1}>
          {label}
        </Text>
        <Menu.Root>
          <Menu.Trigger asChild>
            <Button
              size="xs"
              variant="ghost"
              disabled={isReadOnly || !layer}
              aria-label={`${t('editor.addGuideline')} · ${label}`}
            >
              +
            </Button>
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner>
              <Menu.Content>
                {DIRECTIONS.map(({ angle, labelKey }) => (
                  <Menu.Item
                    key={angle}
                    value={String(angle)}
                    onSelect={() => add(scope, angle)}
                  >
                    {t(labelKey)}
                  </Menu.Item>
                ))}
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>
      </HStack>
      {owner?.guidelines?.map((guide) => (
        <GuidelineRow
          key={`${owner.id} ${guide.id}`}
          glyphId={glyphId}
          scope={scope}
          ownerId={owner.id}
          guide={guide}
          isReadOnly={isReadOnly}
          isSelected={
            !isReadOnly &&
            isSameGuideline(selected, {
              scope,
              id: guide.id,
              ownerId: owner.id,
            }) &&
            (scope === 'font' || selected?.glyphId === glyphId)
          }
        />
      ))}
    </Box>
  )

  const visibilityLabel = t(
    isShown ? 'editor.hideGuidelines' : 'editor.showGuidelines'
  )
  return (
    <Box ref={cardRef} p={4} bg="card" borderRadius="sm">
      <HStack justify="space-between" mb={3}>
        <Heading size="sm" textTransform="uppercase" color="foreground">
          {t('editor.guidelines')}
        </Heading>
        <Tooltip content={visibilityLabel}>
          <IconButton
            size="xs"
            variant="ghost"
            aria-label={visibilityLabel}
            aria-pressed={isShown}
            onClick={() => setShowGuidelines(!isShown)}
          >
            {isShown ? (
              <EyeSolid width={16} height={16} />
            ) : (
              <EyeClosed width={16} height={16} />
            )}
          </IconButton>
        </Tooltip>
      </HStack>
      <Stack gap={3} opacity={isShown ? 1 : 0.5}>
        {renderSection(
          'font',
          hasManyMasters && source
            ? `${t('editor.guidelinesOfFont')} · ${source.name}`
            : t('editor.guidelinesOfFont'),
          source
        )}
        {renderSection('glyph', t('editor.guidelinesOfGlyph'), layer)}
      </Stack>
    </Box>
  )
}
