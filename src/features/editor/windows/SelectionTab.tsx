import { Text } from '@chakra-ui/react'
import { memo, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { GlyphData } from '@/domain'
import { RoundCornersCard } from '@/features/common/corners/RoundCornersCard'
import { CurveToolsCard } from '@/features/common/curves/CurveToolsCard'
import type { useRightPanelModel } from '@/features/common/glyphInspector/hooks/useRightPanelModel'
import { useLockedPathIds } from '@/features/editor/locks/contourLocks'
import { NodeSection } from '@/features/editor/rightPanel/components/NodeSection'
import { TransformCard } from '@/features/editor/rightPanel/components/TransformCard'
import { isStrokeSelected } from '@/features/editor/strokes/selectedStrokes'
import { useIsPointActive } from '@/features/editor/strokes/strokePoint'
import { FoldedRow } from '@/features/editor/windows/FoldedRow'
import { ReadOnlyNote } from '@/features/editor/windows/ReadOnlyNote'
import { SectionList } from '@/features/editor/windows/SectionList'
import { keepExisting } from '@/lib/curves/editGlyphCurves'

interface SelectionTabProps {
  panel: ReturnType<typeof useRightPanelModel>
  glyph: GlyphData
  isShown: boolean
}

// Out of sight it waits, and takes up the changes when it is shown.
const isHidden = (_: SelectionTabProps, next: SelectionTabProps) =>
  !next.isShown

export const SelectionTab = memo(function SelectionTab({
  panel,
  glyph,
}: SelectionTabProps) {
  const { t } = useTranslation()
  const { activeLayer, selectedNodeIds, selectedSegment } = panel
  const isReadOnly = panel.isInterpolatedPreview
  const lockedPathIds = useLockedPathIds(glyph)
  const curveSelection = useMemo(
    () => ({
      ...keepExisting(
        { nodeIds: selectedNodeIds, segment: selectedSegment },
        activeLayer?.paths ?? []
      ),
      lockedPathIds,
    }),
    [activeLayer, lockedPathIds, selectedNodeIds, selectedSegment]
  )
  const isPointActive = useIsPointActive(glyph.id)
  const nodeType =
    selectedNodeIds.length === 1 ? panel.effectiveNodeType : undefined
  const hasSelection = selectedNodeIds.length > 0 || selectedSegment !== null

  return (
    <SectionList>
      {isReadOnly ? (
        <ReadOnlyNote glyph={glyph} />
      ) : !hasSelection ? (
        <Text fontSize="xs" color="mutedForeground">
          {t('editor.windows.nothingSelected')}
        </Text>
      ) : null}
      {lockedPathIds.size > 0 && !isReadOnly ? (
        <Text fontSize="xs" color="mutedForeground">
          {t('editor.locks.scopeNote', { count: lockedPathIds.size })}
        </Text>
      ) : null}
      <TransformCard
        glyph={glyph}
        selectedNodeIds={selectedNodeIds}
        isAboutPoint={isPointActive || nodeType !== undefined}
        onMoveSelection={panel.handleMoveSelection}
        onPathOperation={panel.handlePathOperation}
        onOutlineOffset={panel.handleOutlineOffset}
      >
        <NodeSection
          glyph={glyph}
          nodeType={nodeType}
          isEndpointNode={panel.isEndpointNode}
          isStroke={isStrokeSelected(glyph, selectedNodeIds)}
          segmentType={
            panel.shownSegment
              ? panel.shownSegment.type === 'line'
                ? 'line'
                : 'curve'
              : null
          }
          onConvertSegment={panel.handleConvertSelectedSegment}
          onNodeTypeChange={panel.handleNodeTypeChange}
        />
      </TransformCard>
      <FoldedRow id="corners" label={t('corners.title')}>
        <RoundCornersCard
          glyph={glyph}
          selection={curveSelection}
          isReadOnly={isReadOnly}
        />
      </FoldedRow>
      <FoldedRow id="curves" label={t('curves.title')}>
        <CurveToolsCard
          glyphIds={[glyph.id]}
          selection={curveSelection}
          isReadOnly={isReadOnly}
        />
      </FoldedRow>
    </SectionList>
  )
}, isHidden)
