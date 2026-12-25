import { Button, Grid, Stack, Text } from '@chakra-ui/react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import CornerNodeIcon from '@/assets/icons/CornerNodeIcon.svg?react'
import SmoothNodeIcon from '@/assets/icons/SmoothNodeIcon.svg?react'
import type { GlyphData, NodeType } from '@/domain'
import { Section } from '@/features/common/section/Section'
import { listSelectedStrokes } from '@/features/editor/strokes/selectedStrokes'
import {
  addStrokePoint,
  findActivePoint,
  findRoom,
  toggleStrokeCorner,
} from '@/features/editor/strokes/strokePoint'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import { useStore } from '@/store'

interface NodeSectionProps {
  glyph: GlyphData
  // Undefined unless one node is selected.
  nodeType: NodeType | undefined
  isEndpointNode: boolean
  isStroke: boolean
  segmentType: 'line' | 'curve' | null
  onConvertSegment: () => void
  onNodeTypeChange: (type: NodeType) => void
}

const ICONS = { corner: CornerNodeIcon, smooth: SmoothNodeIcon }

function NodeTypeSection({
  type: shownType,
  isEnd,
  onChange,
  children,
}: {
  type: 'corner' | 'smooth'
  isEnd: boolean
  onChange: (type: 'corner' | 'smooth') => void
  children?: ReactNode
}) {
  const { t } = useTranslation()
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
                variant={shownType === type ? 'solid' : 'outline'}
                aria-pressed={shownType === type}
                disabled={type === 'smooth' && isEnd}
                onClick={() => onChange(type)}
              >
                <Icon />
                {t(`editor.${type}`)}
              </Button>
            )
          })}
        </Grid>
        <Text fontSize="xs" color="mutedForeground">
          {t(
            isEnd
              ? 'editor.nodeHints.endpoint'
              : `editor.nodeHints.${shownType}`
          )}
        </Text>
        {children}
      </Stack>
    </Section>
  )
}

function StrokeSection({ glyph: shownGlyph }: { glyph: GlyphData }) {
  const { t } = useTranslation()
  // The window may be an edit behind.
  const glyph =
    useStore((state) => state.fontData?.glyphs[shownGlyph.id]) ?? shownGlyph
  const selectedNodeIds = useStore((state) => state.selectedNodeIds)
  const activePoint = useStrokeState((state) => state.activePoint)
  const active = findActivePoint(glyph, selectedNodeIds, activePoint)
  const node = active?.stroke.line[active.index]
  const [stroke, ...others] = listSelectedStrokes(glyph, selectedNodeIds)
  const room = stroke && findRoom(stroke.stroke.line, active && activePoint)
  const addButton =
    stroke && others.length === 0 ? (
      <Button
        size="sm"
        variant="outline"
        w="100%"
        title={t('editor.addStrokePointHint')}
        disabled={!room}
        onClick={() => room && addStrokePoint(glyph.id, stroke, room, true)}
      >
        {t('editor.addStrokePoint')}
      </Button>
    ) : null
  if (!active || node?.kind !== 'oncurve') {
    return (
      <Section>
        <Stack gap={2}>
          <Text fontSize="xs" color="mutedForeground">
            {t('editor.strokeSelectedHint')}
          </Text>
          {addButton}
        </Stack>
      </Section>
    )
  }
  const type = node.smooth ? 'smooth' : 'corner'
  return (
    <NodeTypeSection
      type={type}
      isEnd={
        active.index === 0 || active.index === active.stroke.line.length - 1
      }
      onChange={(next) => {
        if (next !== type) toggleStrokeCorner(glyph.id, active, active.index)
      }}
    >
      {addButton}
    </NodeTypeSection>
  )
}

export function NodeSection({
  glyph,
  nodeType,
  isEndpointNode,
  isStroke,
  segmentType,
  onConvertSegment,
  onNodeTypeChange,
}: NodeSectionProps) {
  const { t } = useTranslation()
  if (isStroke) return <StrokeSection glyph={glyph} />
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
    <NodeTypeSection
      type={nodeType}
      isEnd={isEndpointNode}
      onChange={onNodeTypeChange}
    />
  )
}
