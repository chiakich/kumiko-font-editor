import '@/lib/registerPaper'
import { Box } from '@chakra-ui/react'
import { ProjectBar } from '@/features/common/projectControl/ProjectBar'
import { CanvasWorkspace } from '@/features/editor/canvas/CanvasWorkspace'
import { EditorViewTransitionLanding } from '@/features/editor/EditorViewTransitionLanding'
import { GlyphInsightProvider } from '@/features/editor/insight/GlyphInsightProvider'
import { MasterEditNote } from '@/features/editor/masters/MasterEditNote'
import { DetailsWindow } from '@/features/editor/windows/DetailsWindow'
import { EDGE } from '@/features/editor/windows/freeArea'
import { PartWeightProvider } from '@/features/editor/partWeight/PartWeightProvider'
import { PartsWindow } from '@/features/editor/windows/PartsWindow'
import { PhoneBar, PhoneNav } from '@/features/editor/windows/PhoneBars'
import { TopLeftBar } from '@/features/editor/windows/TopLeftBar'
import { useFollowEditor } from '@/features/editor/windows/useFollowEditor'
import { useIsWide } from '@/features/editor/windows/windowSize'

// The canvas is as large as the window; all else floats over it.
export function EditorLayout() {
  const isWide = useIsWide()
  useFollowEditor()

  return (
    <GlyphInsightProvider>
      <PartWeightProvider>
        <Box
          position="relative"
          // Its layers are its own, below menus and dialogs.
          isolation="isolate"
          h="100dvh"
          w="100%"
          overflow="hidden"
          data-editor-frame=""
        >
          {isWide ? <TopLeftBar /> : <PhoneBar />}
          <PartsWindow />
          <Box as="main" position="absolute" inset={0}>
            <CanvasWorkspace />
          </Box>
          {isWide ? (
            <Box
              position="absolute"
              top={`${EDGE}px`}
              right={`${EDGE}px`}
              zIndex={12}
            >
              <ProjectBar />
            </Box>
          ) : null}
          <DetailsWindow />
          {isWide ? null : <PhoneNav />}
        </Box>
      </PartWeightProvider>
      <EditorViewTransitionLanding />
      <MasterEditNote />
    </GlyphInsightProvider>
  )
}
