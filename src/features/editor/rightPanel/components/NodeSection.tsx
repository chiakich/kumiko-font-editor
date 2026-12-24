import { Button, Grid, Stack, Text } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import CornerNodeIcon from '@/assets/icons/CornerNodeIcon.svg?react'
import SmoothNodeIcon from '@/assets/icons/SmoothNodeIcon.svg?react'
import type { NodeType } from '@/domain'
import { Section } from '@/features/common/section/Section'

interface NodeSectionProps {
  // Undefined unless one node is selected.
  nodeType: NodeType | undefined
  isEndpointNode: boolean
  isStroke: boolean
  segmentType: 'line' | 'curve' | null
  onConvertSegment: () => void
  onNodeTypeChange: (type: NodeType) => void
}

const ICONS = { corner: CornerNodeIcon, smooth: SmoothNodeIcon }

export function NodeSection({
  nodeType,
  isEndpointNode,
  isStroke,
  segmentType,
  onConvertSegment,
  onNodeTypeChange,
}: NodeSectionProps) {
  const { t } = useTranslation()
  if (isStroke) {
    return (
      <Section>
        <Text fontSize="xs" color="mutedForeground">
          {t('editor.strokeSelectedHint')}
        </Text>
      </Section>
    )
  }
  if (segmentType && !nodeType) {
    return (
      <Section title={t('editor.segment')}>
        {segmentType === 'line' ? (
          <Button size="sm" variant="outline" onClick={onConvertSegment}>
            {t('editor.convertToCurve')}
          </Button>
        ) : (
          <Text fontSize="xs" color="mutedForeground">
            {t('editor.segmentAlreadyCurve')}
          </Text>
        )}
      </Section>
    )
  }
  if (!nodeType) return null
  if (nodeType !== 'corner' && nodeType !== 'smooth') {
    return (
      <Section title={t('editor.nodeType')}>
        <Text fontSize="xs" color="mutedForeground">
          {t('editor.selectedHandleNoNodeType')}
        </Text>
      </Section>
    )
  }
  return (
    <Section title={t('editor.nodeType')}>
      <Stack gap={2}>
        <Grid templateColumns="repeat(2, minmax(0, 1fr))" gap={2}>
          {(['corner', 'smooth'] as const).map((type) => {
            const Icon = ICONS[type]
            return (
              <Button
                key={type}
                size="sm"
                variant={nodeType === type ? 'solid' : 'outline'}
                aria-pressed={nodeType === type}
                disabled={type === 'smooth' && isEndpointNode}
                onClick={() => onNodeTypeChange(type)}
              >
                <Icon />
                {t(`editor.${type}`)}
              </Button>
            )
          })}
        </Grid>
        <Text fontSize="xs" color="mutedForeground">
          {t(
            isEndpointNode
              ? 'editor.nodeHints.endpoint'
              : `editor.nodeHints.${nodeType}`
          )}
        </Text>
      </Stack>
    </Section>
  )
}
