import { Box, Stack } from '@chakra-ui/react'
import { ControlSlider, List, Text as TextIcon } from 'iconoir-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  buildAutoFeatureSuggestions,
  applyAutoFeatureSuggestion,
  createEmptyOpenTypeFeaturesState,
  createFontFingerprint,
  generateFea,
  ignoreAutoFeatureSuggestion,
  mergeFeatureDiagnostics,
  validateFeatures,
  type AutoFeatureSuggestion,
  type OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures'
import { prewarmOpenTypeFeatureCompiler } from '@/lib/openTypeFeatures'
import { useStore } from '@/store'
import { getMasterKerningPairs } from '@/lib/kerning/resolveKerning'
import { useShapingPreview } from '@/features/common/openTypeFeatures/hooks/useShapingPreview'
import {
  createFeature,
  VALID_FEATURE_TAG,
} from '@/features/common/openTypeFeatures/utils/featureAuthoring'
import { listWorkspaceFeatures } from '@/features/featureWorkspace/workspaceFeatureModel'
import { WorkspacePreviewHome } from '@/features/featureWorkspace/WorkspacePreviewHome'
import { KernPairView } from '@/features/featureWorkspace/KernPairView'
import { FeatureIndexView } from '@/features/featureWorkspace/FeatureIndexView'
import { FeatureDetailView } from '@/features/featureWorkspace/FeatureDetailView'
import { RawFeatureView } from '@/features/featureWorkspace/RawFeatureView'
import { FeatureNav } from '@/features/featureWorkspace/FeatureNav'
import { GlyphClassesView } from '@/features/featureWorkspace/GlyphClassesView'
import { SidePanelElementContext } from '@/features/featureWorkspace/sidePanelElement'
import type { FeatureWorkspaceView } from '@/store/types'
import { WorkspaceLayout } from '@/features/common/workspaceLayout/WorkspaceLayout'
import type { WorkspacePane } from '@/features/common/workspaceLayout/workspacePane'

export function FeatureWorkspaceScreen() {
  // Loading Pyodide dominates the first preview compile; start it on entry.
  useEffect(() => {
    prewarmOpenTypeFeatureCompiler()
  }, [])
  const { t } = useTranslation()
  const fontData = useStore((state) => state.fontData)
  const activeMasterId = useStore((state) => state.activeMasterId)
  const projectTitle = useStore((state) => state.projectTitle)
  const updateFontSettings = useStore((state) => state.updateFontSettings)
  const setWorkspaceView = useStore((state) => state.setWorkspaceView)
  const workspaceRequest = useStore((state) => state.featureWorkspaceRequest)
  const requestFeatureWorkspace = useStore(
    (state) => state.requestFeatureWorkspace
  )
  const savedSnapshot = useStore.getState().featureWorkspaceSnapshot
  const setFeatureWorkspaceSnapshot = useStore(
    (state) => state.setFeatureWorkspaceSnapshot
  )
  const [view, setView] = useState<FeatureWorkspaceView>(
    savedSnapshot?.view ?? { kind: 'index' }
  )
  // Consume a deep-link request from another screen (editor panels).
  useEffect(() => {
    if (!workspaceRequest) {
      return
    }
    const timer = setTimeout(() => {
      requestFeatureWorkspace(null)
      if (workspaceRequest.kind === 'feature') {
        const target = useStore
          .getState()
          .fontData?.openTypeFeatures?.features.find(
            (feature) => feature.tag === workspaceRequest.tag
          )
        setView(
          target
            ? { kind: 'feature', featureId: target.id }
            : { kind: 'raw', tag: workspaceRequest.tag }
        )
      } else {
        setView({ kind: workspaceRequest.kind })
      }
    }, 0)
    return () => clearTimeout(timer)
  }, [workspaceRequest, requestFeatureWorkspace])
  const [activePane, setActivePane] = useState<WorkspacePane>('center')
  const [sidePanelElement, setSidePanelElement] = useState<HTMLElement | null>(
    null
  )

  const openTypeFeatures = useMemo(
    () =>
      fontData?.openTypeFeatures ??
      (fontData
        ? createEmptyOpenTypeFeaturesState(createFontFingerprint(fontData))
        : undefined),
    [fontData]
  )

  const preview = useShapingPreview({
    fontData,
    openTypeFeatures,
    initialText: savedSnapshot?.text,
    initialDirection: savedSnapshot?.direction,
    initialLanguageOptionId: savedSnapshot?.languageOptionId,
  })
  // Keep the snapshot current so leaving the workspace never loses state.
  // Debounced: a store write per keystroke would wake every subscriber for
  // scratch UI state.
  useEffect(() => {
    const timer = setTimeout(() => {
      setFeatureWorkspaceSnapshot({
        view,
        text: preview.text,
        direction: preview.direction,
        languageOptionId: preview.languageOptionId,
      })
    }, 300)
    return () => clearTimeout(timer)
  }, [
    view,
    preview.text,
    preview.direction,
    preview.languageOptionId,
    setFeatureWorkspaceSnapshot,
  ])

  const diagnostics = useMemo(
    () =>
      fontData && openTypeFeatures
        ? mergeFeatureDiagnostics(
            openTypeFeatures.diagnostics,
            validateFeatures(openTypeFeatures, fontData)
          )
        : (openTypeFeatures?.diagnostics ?? []),
    [fontData, openTypeFeatures]
  )
  const generatedFea = useMemo(
    () => (openTypeFeatures ? generateFea(openTypeFeatures) : null),
    [openTypeFeatures]
  )
  const suggestions = useMemo(
    () =>
      fontData && openTypeFeatures
        ? buildAutoFeatureSuggestions(fontData, openTypeFeatures)
        : [],
    [fontData, openTypeFeatures]
  )

  if (!fontData || !openTypeFeatures || !generatedFea) {
    return null
  }

  const handleChange = (next: OpenTypeFeaturesState) => {
    updateFontSettings({ openTypeFeatures: next })
  }
  const acceptSuggestion = (suggestion: AutoFeatureSuggestion) =>
    handleChange(applyAutoFeatureSuggestion(openTypeFeatures, suggestion))
  const ignoreSuggestion = (suggestion: AutoFeatureSuggestion) =>
    handleChange(ignoreAutoFeatureSuggestion(openTypeFeatures, suggestion))

  const rows = listWorkspaceFeatures(openTypeFeatures, diagnostics, {
    // Follows the active master, like the kern workbench the row opens.
    projectKerningPairCount: getMasterKerningPairs(fontData, activeMasterId)
      .length,
    projectVerticalKerningPairCount: getMasterKerningPairs(
      fontData,
      activeMasterId,
      'vertical'
    ).length,
  })
  const selectedFeature =
    view.kind === 'feature'
      ? (openTypeFeatures.features.find(
          (feature) => feature.id === view.featureId
        ) ?? null)
      : null
  const openView = (next: FeatureWorkspaceView) => {
    setView(next)
    setActivePane('center')
  }
  const openFeature = (featureId: string) =>
    openView({ kind: 'feature', featureId })
  const openRow = (row: (typeof rows)[number]) => {
    if (row.isProjectKerning) {
      openView({
        kind: 'kern',
        orientation: row.tag === 'vkrn' ? 'vertical' : 'horizontal',
      })
    } else if (row.featureId) {
      openFeature(row.featureId)
    } else {
      openView({ kind: 'raw', tag: row.tag })
    }
  }
  const commitNewFeature = (rawTag: string) => {
    const tag = rawTag.trim().toLowerCase()
    if (tag === 'kern' || tag === 'vkrn') {
      openView({
        kind: 'kern',
        orientation: tag === 'vkrn' ? 'vertical' : 'horizontal',
      })
      return
    }
    if (!VALID_FEATURE_TAG.test(tag)) {
      return
    }
    const existingRow = rows.find((row) => row.tag === tag)
    if (existingRow) {
      openRow(existingRow)
      return
    }
    const created = createFeature(openTypeFeatures, tag)
    if (!created) {
      return
    }
    if (created.state !== openTypeFeatures) {
      handleChange(created.state)
    }
    openFeature(created.featureId)
  }

  // The text may have been classified, or removed, since the view was opened.
  const rawTag =
    view.kind === 'raw' &&
    rows.some((row) => row.tag === view.tag && !row.featureId)
      ? view.tag
      : null
  const selectedTag =
    view.kind === 'kern'
      ? view.orientation === 'vertical'
        ? 'vkrn'
        : 'kern'
      : (rawTag ?? selectedFeature?.tag ?? null)

  return (
    <SidePanelElementContext value={sidePanelElement}>
      <WorkspaceLayout
        activePane={activePane}
        bg="background"
        leftWidth="280px"
        navigationLabel={t('featureWorkspace.navigation')}
        left={{
          content: (
            <FeatureNav
              classCount={openTypeFeatures.glyphClasses.length}
              projectTitle={projectTitle}
              rows={rows}
              selectedTag={selectedTag}
              view={view}
              onAddFeature={commitNewFeature}
              onBack={() => setWorkspaceView('overview')}
              onOpenRow={openRow}
              onViewChange={openView}
            />
          ),
          icon: List,
          label: t('featureWorkspace.paneFeatures'),
        }}
        center={{
          content:
            view.kind === 'classes' ? (
              <GlyphClassesView
                fontData={fontData}
                state={openTypeFeatures}
                onStateChange={handleChange}
              />
            ) : view.kind === 'kern' ? (
              <KernPairView
                orientation={view.orientation ?? 'horizontal'}
                fontData={fontData}
                state={openTypeFeatures}
                onOpenIrKern={openFeature}
                onOrientationChange={(orientation) =>
                  openView({ kind: 'kern', orientation })
                }
                onPreviewText={(text) => {
                  preview.setText(text)
                  openView({ kind: 'home' })
                }}
              />
            ) : view.kind === 'home' ? (
              <WorkspacePreviewHome
                preview={preview}
                state={openTypeFeatures}
                fontData={fontData}
                onOpenFeature={openFeature}
                onShowSidePanel={() => setActivePane('right')}
              />
            ) : rawTag ? (
              <RawFeatureView
                key={rawTag}
                state={openTypeFeatures}
                fontData={fontData}
                tag={rawTag}
                onStateChange={handleChange}
              />
            ) : selectedFeature ? (
              <FeatureDetailView
                key={selectedFeature.id}
                feature={selectedFeature}
                state={openTypeFeatures}
                fontData={fontData}
                generatedFea={generatedFea}
                onStateChange={handleChange}
              />
            ) : (
              // The index doubles as the fallback for a stale feature selection.
              <FeatureIndexView
                state={openTypeFeatures}
                fontData={fontData}
                diagnostics={diagnostics}
                suggestions={suggestions}
                onStateChange={handleChange}
                onOpenRow={openRow}
                onAcceptSuggestion={acceptSuggestion}
                onIgnoreSuggestion={ignoreSuggestion}
              />
            ),
          icon: TextIcon,
          label: t('featureWorkspace.paneRules'),
        }}
        right={{
          content: (
            <Box h="100%" p={4} overflowY="auto" bg="background">
              <Stack ref={setSidePanelElement} gap={4} />
            </Box>
          ),
          icon: ControlSlider,
          label: t('featureWorkspace.panePreview'),
        }}
        onActivePaneChange={setActivePane}
      />
    </SidePanelElementContext>
  )
}
