import { Box, Stack, Tabs, Text, useDisclosure } from '@chakra-ui/react'
import { useEffect, useMemo, useState } from 'react'
import { RoundCornersCard } from '@/features/common/corners/RoundCornersCard'
import { CurveToolsCard } from '@/features/common/curves/CurveToolsCard'
import { keepExisting } from '@/lib/curves/editGlyphCurves'
import { ExportErrorModal } from '@/features/common/fontExport/ExportErrorModal'
import { ExportFontModal } from '@/features/common/fontExport/ExportFontModal'
import { useFontExport } from '@/features/common/fontExport/useFontExport'
import { GitHubCommitModal } from '@/features/common/glyphInspector/components/GitHubCommitModal'
import { GlyphSummaryCard } from '@/features/common/glyphInspector/components/GlyphSummaryCard'
import { useRightPanelModel } from '@/features/common/glyphInspector/hooks/useRightPanelModel'
import {
  SlidingTabList,
  SlidingTabsContentGroup,
  SlidingTabsRoot,
} from '@/features/common/SlidingTabList'
import { saveFontSettings } from '@/features/common/projectControl/fontSettings/utils/saveFontSettings'
import { FontSettingsModal } from '@/features/common/projectControl/FontSettingsModal'
import { ProjectControlActions } from '@/features/common/projectControl/ProjectControlActions'
import { FontQualityCheckModal } from '@/features/common/qualityCheck/QualityCheckModal'
import { DesignspaceLocationControl } from '@/features/editor/canvas/workspace/components/DesignspaceLocationControl'
import { CommentsCard } from '@/features/editor/comments/CommentsCard'
import { useLockedPathIds } from '@/features/editor/locks/contourLocks'
import { GlyphInsightCard } from '@/features/editor/rightPanel/components/GlyphInsightCard'
import { GuidelinesCard } from '@/features/editor/rightPanel/components/GuidelinesCard'
import { InterpolationDiagnosticsCard } from '@/features/editor/rightPanel/components/InterpolationDiagnosticsCard'
import { MetricsCard } from '@/features/editor/rightPanel/components/MetricsCard'
import { LayerListCard } from '@/features/editor/rightPanel/components/LayerListCard'
import { isStrokeSelected } from '@/features/editor/strokes/selectedStrokes'
import { NodeInspectorCard } from '@/features/editor/rightPanel/components/NodeInspectorCard'
import { TransformCard } from '@/features/editor/rightPanel/components/TransformCard'
import { BehaviorsPanel } from '@/features/editor/rightPanel/behaviors/BehaviorsPanel'
import { KerningPanel } from '@/features/editor/rightPanel/kerning/KerningPanel'
import { useStableCallback } from '@/hooks/useStableCallback'
import { useStore } from '@/store'
import { useTranslation } from 'react-i18next'

export function EditorRightPanel() {
  const { t } = useTranslation()

  const panel = useRightPanelModel()
  const { activeLayer, selectedNodeIds, selectedSegment } = panel
  const lockedPathIds = useLockedPathIds(panel.glyph)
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
  const exportModal = useDisclosure()
  const fontSettingsModal = useDisclosure()
  const qualityCheckModal = useDisclosure()
  const fontExport = useFontExport({ isModalOpen: exportModal.open })
  const [activeTabIndex, setActiveTabIndex] = useState(0)
  const tabRequest = useStore((state) => state.editorRightPanelTabRequest)
  const requestEditorRightPanelTab = useStore(
    (state) => state.requestEditorRightPanelTab
  )
  // Other screens (feature workspace) can ask for a tab; consume once.
  useEffect(() => {
    if (tabRequest === null) {
      return
    }
    const timer = setTimeout(() => {
      setActiveTabIndex(tabRequest)
      requestEditorRightPanelTab(null)
    }, 0)
    return () => clearTimeout(timer)
  }, [tabRequest, requestEditorRightPanelTab])

  const { gitHubCommitFlow } = panel
  const {
    conflictCount,
    hasSubmitError,
    isSubmitting,
    pendingChangeCount,
    versionMenuProps,
  } = gitHubCommitFlow
  const isSignedIn = Boolean(gitHubCommitFlow.modalProps.githubViewer)
  const gitStatus = useMemo(
    () => ({
      pendingChangeCount,
      conflictCount,
      hasSubmitError,
      isSubmitting,
      isSignedIn,
    }),
    [
      pendingChangeCount,
      conflictCount,
      hasSubmitError,
      isSubmitting,
      isSignedIn,
    ]
  )
  const onSwitchToDraft = useStableCallback(versionMenuProps.onSwitchToDraft)
  const onSwitchToMergeTarget = useStableCallback(
    versionMenuProps.onSwitchToMergeTarget
  )
  const { activeTarget, changeDrafts, forkStatus, isSwitching } =
    versionMenuProps
  const versionMenu = useMemo(
    () => ({
      activeTarget,
      changeDrafts,
      forkStatus,
      isSwitching,
      onSwitchToDraft,
      onSwitchToMergeTarget,
    }),
    [
      activeTarget,
      changeDrafts,
      forkStatus,
      isSwitching,
      onSwitchToDraft,
      onSwitchToMergeTarget,
    ]
  )
  const openGitHubModal = useStableCallback(
    () => void gitHubCommitFlow.openGitHubModal()
  )

  return (
    <Box
      p={4}
      h="100%"
      overflowY="auto"
      bg="background"
      backgroundSize="26px 26px"
      backgroundRepeat="repeat"
    >
      <Stack gap={5}>
        <ProjectControlActions
          hasGitHubSource={panel.hasGitHubSource}
          gitStatus={gitStatus}
          versionMenu={versionMenu}
          isSavingToLocal={fontExport.isExporting}
          onOpenExportModal={exportModal.onOpen}
          onOpenFontSettingsModal={fontSettingsModal.onOpen}
          onOpenGitHubModal={openGitHubModal}
          onOpenQualityCheckModal={qualityCheckModal.onOpen}
        />

        {!panel.glyph ? (
          <Text fontSize="sm" color="mutedForeground" fontFamily="mono">
            {t('editor.noGlyphSelected')}
          </Text>
        ) : (
          <SlidingTabsRoot
            size="sm"
            value={String(activeTabIndex)}
            onValueChange={(details) =>
              setActiveTabIndex(Number(details.value))
            }
          >
            <SlidingTabList
              activeIndex={activeTabIndex}
              labels={TAB_KEYS.map((key) => (
                <Text
                  key={key}
                  as="span"
                  display="inline-flex"
                  alignItems="center"
                  fontSize="xs"
                  fontWeight="800"
                  lineHeight={1}
                >
                  {t(`editor.rightPanelTabs.${key}`)}
                </Text>
              ))}
              layoutGroupId="editor-right-panel-tabs"
              w="100%"
            />
            <SlidingTabsContentGroup mt={4}>
              <Tabs.Content value="0" px={0} pb={0}>
                <Stack gap={4}>
                  <GlyphSummaryCard
                    activeLayer={panel.activeLayer ?? null}
                    availableLayers={panel.availableLayers}
                    glyph={panel.glyph}
                    workspaceView={panel.workspaceView}
                    showLayerSelect={false}
                    onDeleteGlyph={panel.handleDeleteGlyph}
                    onEnterEditor={() => panel.setWorkspaceView('editor')}
                    onGlyphColorChange={panel.handleGlyphColorChange}
                    onLayerChange={panel.selectLayer}
                  />

                  <CommentsCard glyph={panel.glyph} />

                  <LayerListCard
                    glyphId={panel.glyph.id}
                    layers={panel.availableLayers}
                    activeLayerId={
                      panel.glyph.activeLayerId ?? 'public.default'
                    }
                    onSelectLayer={panel.selectLayer}
                  />

                  <DesignspaceLocationControl />

                  <InterpolationDiagnosticsCard
                    diagnostics={panel.interpolationDiagnostics}
                    glyph={panel.glyph}
                  />

                  <NodeInspectorCard
                    effectiveNodeType={panel.effectiveNodeType}
                    isEndpointNode={panel.isEndpointNode}
                    isOnCurveNode={panel.isOnCurveNode}
                    isStroke={isStrokeSelected(
                      panel.glyph,
                      panel.selectedNodeIds
                    )}
                    nodeRef={panel.nodeRef}
                    selectedNode={panel.selectedNode ?? null}
                    selectedSegment={panel.selectedSegment}
                    onCoordinateChange={panel.handleCoordinateChange}
                    onConvertSelectedSegment={
                      panel.handleConvertSelectedSegment
                    }
                    onNodeTypeChange={panel.handleNodeTypeChange}
                  />

                  <MetricsCard
                    glyphId={panel.glyph.id}
                    layer={panel.activeLayer}
                    layerMetrics={panel.activeLayerMetrics}
                    isReadOnly={panel.isInterpolatedPreview}
                    onMetricsChange={panel.handleMetricsChange}
                  />

                  <GuidelinesCard
                    glyphId={panel.glyph.id}
                    layer={panel.activeLayer ?? null}
                    isReadOnly={panel.isInterpolatedPreview}
                  />

                  <GlyphInsightCard />
                </Stack>
              </Tabs.Content>
              <Tabs.Content value="1" px={0} pb={0}>
                <Stack gap={4}>
                  {lockedPathIds.size > 0 && !panel.isInterpolatedPreview ? (
                    <Text fontSize="xs" color="mutedForeground">
                      {t('editor.locks.scopeNote', {
                        count: lockedPathIds.size,
                      })}
                    </Text>
                  ) : null}
                  <TransformCard
                    glyph={panel.glyph}
                    selectedNodeIds={panel.selectedNodeIds}
                    onMoveSelection={panel.handleMoveSelection}
                    onPathOperation={panel.handlePathOperation}
                    onOutlineOffset={panel.handleOutlineOffset}
                  />
                  <RoundCornersCard
                    glyph={panel.glyph}
                    selection={curveSelection}
                    isReadOnly={panel.isInterpolatedPreview}
                  />
                  <CurveToolsCard
                    glyphIds={[panel.glyph.id]}
                    selection={curveSelection}
                    isReadOnly={panel.isInterpolatedPreview}
                  />
                </Stack>
              </Tabs.Content>
              <Tabs.Content value="2" px={0} pb={0}>
                {panel.fontData ? (
                  <BehaviorsPanel
                    fontData={panel.fontData}
                    glyph={panel.glyph}
                  />
                ) : null}
              </Tabs.Content>
              <Tabs.Content value="3" px={0} pb={0}>
                <KerningPanel fontData={panel.fontData} />
              </Tabs.Content>
            </SlidingTabsContentGroup>
          </SlidingTabsRoot>
        )}
      </Stack>
      <ExportFontModal
        isOpen={exportModal.open}
        canExport={fontExport.canExport}
        isExporting={fontExport.isExporting}
        loadingText={fontExport.loadingText}
        openTypeWarnings={fontExport.openTypeExportWarnings}
        glyphsWarnings={fontExport.glyphsExportWarnings}
        exportInstances={fontExport.exportInstances}
        canExportVariableFont={fontExport.canExportVariableFont}
        sourceFormat={fontExport.sourceFormat}
        onClose={exportModal.onClose}
        onExport={(format, options) =>
          void fontExport.exportFont(format, options)
        }
      />
      <ExportErrorModal
        report={fontExport.exportErrorReport}
        onClose={fontExport.closeExportErrorReport}
        onRetryWithoutFeatures={fontExport.retryExportWithoutFeatures}
      />
      {fontSettingsModal.open ? (
        <FontSettingsModal
          fontData={panel.fontData}
          isOpen={fontSettingsModal.open}
          projectTitle={panel.projectTitle}
          onClose={fontSettingsModal.onClose}
          onSave={saveFontSettings}
        />
      ) : null}
      <GitHubCommitModal
        {...panel.gitHubCommitFlow.modalProps}
        qualitySummary={panel.commitQualityReport.summary}
        onOpenQualityCheck={qualityCheckModal.onOpen}
      />
      <FontQualityCheckModal
        isOpen={qualityCheckModal.open}
        onClose={qualityCheckModal.onClose}
      />
    </Box>
  )
}

const TAB_KEYS = ['inspect', 'transform', 'features', 'kerning'] as const
