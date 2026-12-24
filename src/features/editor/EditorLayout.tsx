import '@/lib/registerPaper'
import { ControlSlider, DesignPencil, Puzzle } from 'iconoir-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkspaceLayout } from '@/features/common/workspaceLayout/WorkspaceLayout'
import type { WorkspacePane } from '@/features/common/workspaceLayout/workspacePane'
import { useStore } from '@/store'
import { useOutlineMarksStore } from '@/features/common/qualityCheck/outlineMarksStore'
import { CanvasWorkspace } from '@/features/editor/canvas/CanvasWorkspace'
import { EditorViewTransitionLanding } from '@/features/editor/EditorViewTransitionLanding'
import { useCompareStore } from '@/features/editor/compare/compareStore'
import { GlyphInsightProvider } from '@/features/editor/insight/GlyphInsightProvider'
import { MasterEditNote } from '@/features/editor/masters/MasterEditNote'
import { LeftPanel } from '@/features/editor/leftPanel/LeftPanel'
import { useTracingImageStore } from '@/features/editor/tracingImage/tracingImageStore'
import { EditorRightPanel } from '@/features/editor/rightPanel/EditorRightPanel'

export function EditorLayout() {
  const { t } = useTranslation()
  const [activePane, setActivePane] = useState<WorkspacePane>(() =>
    useStore.getState().editorRightPanelTabRequest === null ? 'center' : 'right'
  )

  // On a phone the change would otherwise happen behind the open pane.
  useEffect(
    () =>
      useStore.subscribe((state, previous) => {
        const hasRenamedGlyph = previous.editorGlyphIds.some(
          (glyphId) => !state.fontData?.glyphs[glyphId]
        )
        if (
          !hasRenamedGlyph &&
          state.editorGlyphIds.join() !== previous.editorGlyphIds.join()
        ) {
          setActivePane('center')
        } else if (
          state.openedComment !== previous.openedComment &&
          state.openedComment?.from === 'list'
        ) {
          setActivePane('center')
        } else if (
          state.editorRightPanelTabRequest !== null &&
          state.editorRightPanelTabRequest !==
            previous.editorRightPanelTabRequest
        ) {
          setActivePane('right')
        }
      }),
    []
  )

  useEffect(
    () =>
      useTracingImageStore.subscribe((state, previous) => {
        if (
          (state.adjustedFrom && !previous.adjustedFrom) ||
          (previous.picking && state.record !== previous.record)
        ) {
          setActivePane('center')
        }
      }),
    []
  )

  useEffect(
    () =>
      useOutlineMarksStore.subscribe((state, previous) => {
        if (state.opened !== previous.opened && state.opened?.from === 'list') {
          setActivePane('center')
        }
      }),
    []
  )
  useEffect(
    () =>
      useCompareStore.subscribe((state, previous) => {
        if (
          state.isOpen &&
          (!previous.isOpen || state.glyphId !== previous.glyphId)
        ) {
          setActivePane('center')
        }
      }),
    []
  )

  return (
    <GlyphInsightProvider>
      <WorkspaceLayout
        activePane={activePane}
        bg="foreground"
        leftWidth="300px"
        navigationLabel={t('workspaceLayout.navigation')}
        left={{
          content: <LeftPanel />,
          icon: Puzzle,
          label: t('workspaceLayout.editorLeft'),
        }}
        center={{
          content: <CanvasWorkspace />,
          icon: DesignPencil,
          label: t('workspaceLayout.editorCenter'),
        }}
        right={{
          content: <EditorRightPanel />,
          icon: ControlSlider,
          label: t('workspaceLayout.editorRight'),
        }}
        onActivePaneChange={setActivePane}
      />
      <EditorViewTransitionLanding />
      <MasterEditNote />
    </GlyphInsightProvider>
  )
}
