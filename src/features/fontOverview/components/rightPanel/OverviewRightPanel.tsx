import { Box, Stack, Text, useDisclosure } from '@chakra-ui/react'
import { BatchTransformCard } from '@/features/fontOverview/components/rightPanel/BatchTransformCard'
import { BatchRoundCornersCard } from '@/features/common/corners/BatchRoundCornersCard'
import { CurveToolsCard } from '@/features/common/curves/CurveToolsCard'
import { GlyphSummaryCard } from '@/features/common/glyphInspector/components/GlyphSummaryCard'
import { useRightPanelModel } from '@/features/common/glyphInspector/hooks/useRightPanelModel'
import { SelectedGlyphsCard } from '@/features/fontOverview/components/rightPanel/SelectedGlyphsCard'
import { useGlyphGeometryLoader } from '@/features/fontOverview/hooks/useGlyphGeometryLoader'
import { ProjectBar } from '@/features/common/projectControl/ProjectBar'
import { SelectedGlyphQualityCheckModal } from '@/features/common/qualityCheck/QualityCheckModal'
import { useTranslation } from 'react-i18next'

interface OverviewRightPanelProps {
  selectedGlyphIds?: string[]
  onDeleteSelectedGlyphs: () => void
  onEnterEditor: (glyphId: string) => void
}

export function OverviewRightPanel({
  selectedGlyphIds = [],
  onDeleteSelectedGlyphs,
  onEnterEditor,
}: OverviewRightPanelProps) {
  const { t } = useTranslation()

  const panel = useRightPanelModel()
  const loadGlyphGeometry = useGlyphGeometryLoader()
  const qualityCheckModal = useDisclosure()

  const hasSelection = selectedGlyphIds.length > 0
  const hasMultiSelection = selectedGlyphIds.length >= 2
  const handleEnterSelectedGlyphs = () => {
    const primaryGlyphId = selectedGlyphIds[0]
    if (primaryGlyphId) {
      onEnterEditor(primaryGlyphId)
    }
  }
  const handleOpenSelectedQualityCheck = () => {
    if (hasSelection) {
      qualityCheckModal.onOpen()
    }
  }

  return (
    <Box
      p={4}
      h="100%"
      overflowY="auto"
      bg="background"
      backgroundSize="26px 26px"
      backgroundRepeat="repeat"
    >
      <Stack gap={4}>
        <ProjectBar panel={panel} />

        {hasMultiSelection ? (
          <>
            <SelectedGlyphsCard
              selectedGlyphIds={selectedGlyphIds}
              onDeleteGlyphs={onDeleteSelectedGlyphs}
              onEnterEditor={handleEnterSelectedGlyphs}
              onOpenQualityCheck={handleOpenSelectedQualityCheck}
            />
            <BatchTransformCard selectedGlyphIds={selectedGlyphIds} />
            <BatchRoundCornersCard
              glyphIds={selectedGlyphIds}
              onLoadGlyphs={loadGlyphGeometry}
            />
            <CurveToolsCard
              glyphIds={selectedGlyphIds}
              onLoadGlyphs={loadGlyphGeometry}
            />
          </>
        ) : !panel.glyph ? (
          <Text fontSize="sm" color="mutedForeground" fontFamily="mono">
            {t('fontOverview.noGlyphSelected')}
          </Text>
        ) : (
          <GlyphSummaryCard
            activeLayer={panel.activeLayer ?? null}
            availableLayers={panel.availableLayers}
            glyph={panel.glyph}
            workspaceView={panel.workspaceView}
            onDeleteGlyph={panel.handleDeleteGlyph}
            onEnterEditor={() => {
              if (panel.glyph) {
                onEnterEditor(panel.glyph.id)
              }
            }}
            onGlyphColorChange={panel.handleGlyphColorChange}
            onOpenQualityCheck={handleOpenSelectedQualityCheck}
            onLayerChange={panel.selectLayer}
          />
        )}
      </Stack>
      {qualityCheckModal.open ? (
        <SelectedGlyphQualityCheckModal
          isOpen
          onClose={qualityCheckModal.onClose}
          selectedGlyphIds={hasSelection ? selectedGlyphIds : undefined}
        />
      ) : null}
    </Box>
  )
}
