import {
  Box,
  Flex,
  Grid,
  GridItem,
  Heading,
  Input,
  Text,
} from '@chakra-ui/react'
import { useEffect, useState } from 'react'
import type { GlyphLayerData, GlyphMetrics } from '@/domain'
import { useTranslation } from 'react-i18next'
import { VerticalMetricsFields } from '@/features/editor/vertical/VerticalMetricsFields'
import { WritingDirectionSwitch } from '@/features/editor/vertical/WritingDirectionSwitch'
import { useIsSetInColumns } from '@/lib/preferences/writingDirection'
import { useStore } from '@/store'

type MetricField = 'lsb' | 'rsb' | 'width'

interface MetricsCardProps {
  glyphId: string
  layer: GlyphLayerData | null | undefined
  layerMetrics: GlyphMetrics | null | undefined
  isReadOnly?: boolean
  onMetricsChange: (field: MetricField, value: string) => void
}

const metricFields: MetricField[] = ['lsb', 'width', 'rsb']

const formatMetrics = (metrics: GlyphMetrics | null | undefined) => ({
  lsb: String(metrics?.lsb ?? 0),
  width: String(metrics?.width ?? 0),
  rsb: String(metrics?.rsb ?? 0),
})

export function MetricsCard({
  glyphId,
  layer,
  layerMetrics,
  isReadOnly = false,
  onMetricsChange,
}: MetricsCardProps) {
  const { t } = useTranslation()
  const isInColumn = useIsSetInColumns(useStore((state) => state.projectId))
  // Read here, as it changes with every move of a drag.
  const previewMetrics = useStore((state) =>
    state.previewGlyphMetrics?.glyphId === glyphId
      ? state.previewGlyphMetrics.metrics
      : null
  )
  const displayedMetrics = previewMetrics ?? layerMetrics

  const [focusedField, setFocusedField] = useState<MetricField | null>(null)
  const [draftMetrics, setDraftMetrics] = useState(() =>
    formatMetrics(displayedMetrics)
  )

  useEffect(() => {
    const nextMetrics = formatMetrics(displayedMetrics)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraftMetrics((currentMetrics) => ({
      lsb: focusedField === 'lsb' ? currentMetrics.lsb : nextMetrics.lsb,
      width:
        focusedField === 'width' ? currentMetrics.width : nextMetrics.width,
      rsb: focusedField === 'rsb' ? currentMetrics.rsb : nextMetrics.rsb,
    }))
  }, [displayedMetrics, focusedField])

  const handleMetricChange = (field: MetricField, value: string) => {
    setDraftMetrics((currentMetrics) => ({
      ...currentMetrics,
      [field]: value,
    }))

    if (!isReadOnly && value.trim() !== '') {
      onMetricsChange(field, value)
    }
  }

  const handleBlur = (field: MetricField) => {
    setFocusedField(null)
    if (draftMetrics[field].trim() === '') {
      setDraftMetrics((currentMetrics) => ({
        ...currentMetrics,
        [field]: String(displayedMetrics?.[field] ?? 0),
      }))
    }
  }

  return (
    <Box p={4} bg="card" borderRadius="sm">
      <Flex align="center" justify="space-between" gap={2} mb={3}>
        <Heading size="sm" textTransform="uppercase" color="foreground">
          {t('editor.metrics')}
        </Heading>
        <WritingDirectionSwitch />
      </Flex>
      {isInColumn && layer ? (
        <VerticalMetricsFields
          key={`${glyphId}:${layer.id}`}
          glyphId={glyphId}
          layer={layer}
          isReadOnly={isReadOnly}
        />
      ) : (
        <Grid templateColumns="repeat(3, minmax(0, 1fr))" gap={3}>
          {metricFields.map((field) => (
            <GridItem key={field}>
              <Text
                fontSize="xs"
                color="mutedForeground"
                mb={1}
                fontFamily="mono"
              >
                {field === 'lsb' ? 'LSB' : field === 'rsb' ? 'RSB' : 'Width'}
              </Text>
              <Input
                size="sm"
                type="number"
                value={draftMetrics[field]}
                disabled={isReadOnly}
                onFocus={() => setFocusedField(field)}
                onBlur={() => handleBlur(field)}
                onChange={(event) =>
                  handleMetricChange(field, event.target.value)
                }
              />
            </GridItem>
          ))}
        </Grid>
      )}
    </Box>
  )
}
