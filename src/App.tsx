import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { ScreenErrorBoundary } from '@/features/common/screenError/ScreenErrorBoundary'
import { preloadEditorLayout } from '@/features/common/viewTransition/preloadEditorLayout'
import { preloadFontOverview } from '@/features/common/viewTransition/preloadFontOverview'
import { OverviewReturnHeroOverlay } from '@/features/common/viewTransition/OverviewReturnHeroOverlay'
import { useAssistantConnection } from '@/features/common/assistant/useAssistantConnection'
import { useAutoDraftSave } from '@/hooks/useAutoDraftSave'
import { useBrowserBack } from '@/hooks/useBrowserBack'
import { useKeepStorage } from '@/hooks/useKeepStorage'
import { useWatchUnfinished } from '@/features/common/unfinished/useWatchUnfinished'
import { watchDatabase } from '@/features/common/projectUpdates/databaseNotices'
import { useProjectBroadcastSync } from '@/features/common/projectUpdates/useProjectBroadcastSync'
import { useApplyColorMode } from '@/lib/preferences/colorMode'
import { useStore } from '@/store'

const Home = lazy(() =>
  import('@/features/home/Home').then((module) => ({ default: module.Home }))
)
const FontOverviewScreen = lazy(() =>
  preloadFontOverview().then((module) => ({
    default: module.FontOverviewScreen,
  }))
)
const EditorLayout = lazy(() =>
  preloadEditorLayout().then((module) => ({ default: module.EditorLayout }))
)
const FeatureWorkspaceScreen = lazy(() =>
  import('@/features/featureWorkspace/FeatureWorkspaceScreen').then(
    (module) => ({ default: module.FeatureWorkspaceScreen })
  )
)

function Screen({ name, children }: { name: string; children: ReactNode }) {
  return (
    <ScreenErrorBoundary screen={name}>
      <Suspense fallback={null}>{children}</Suspense>
    </ScreenErrorBoundary>
  )
}

// Follows every edit, which must not render the screens along with it.
function BackgroundTasks() {
  useApplyColorMode()
  useAutoDraftSave()
  useBrowserBack()
  useProjectBroadcastSync()
  useEffect(watchDatabase, [])
  useKeepStorage()
  useWatchUnfinished()
  useAssistantConnection()
  return null
}

function CurrentScreen() {
  const hasProject = useStore((state) => state.fontData !== null)
  const workspaceView = useStore((state) => state.workspaceView)

  if (!hasProject) {
    return (
      <Screen name="home">
        <Home />
      </Screen>
    )
  }

  if (workspaceView === 'features') {
    return (
      <Screen name={workspaceView}>
        <FeatureWorkspaceScreen />
      </Screen>
    )
  }

  return (
    <>
      <Screen name={workspaceView}>
        {workspaceView === 'overview' ? (
          <FontOverviewScreen />
        ) : (
          <EditorLayout />
        )}
      </Screen>
      <OverviewReturnHeroOverlay />
    </>
  )
}

function App() {
  return (
    <>
      <BackgroundTasks />
      <CurrentScreen />
    </>
  )
}

export default App
