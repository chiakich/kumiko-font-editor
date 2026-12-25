import { useEffect } from 'react'
import { Box, Grid, VStack, Separator } from '@chakra-ui/react'
import { DesignspaceImportChoiceModal } from '@/features/home/components/DesignspaceImportChoiceModal'
import { GitHubImportCard } from '@/features/home/components/GitHubImportCard'
import { HomeFooter } from '@/features/home/components/HomeFooter'
import { HomeHeader } from '@/features/home/components/HomeHeader'
import { LocalImportCard } from '@/features/home/components/LocalImportCard'
import { PendingGitHubImportModal } from '@/features/home/components/PendingGitHubImportModal'
import { RecentProjectsList } from '@/features/home/components/RecentProjectsList'
import { loadProjectImport } from '@/features/home/utils/loadImporters'
import { preloadFontOverview } from '@/features/common/viewTransition/preloadFontOverview'
import { useHomeProjects } from '@/features/home/hooks/useHomeProjects'

const PRELOAD_DELAY_MS = 1500

export function Home() {
  // Most visits go on to open a project, so fetch the next screen early.
  useEffect(() => {
    const timer = setTimeout(() => {
      void Promise.allSettled([preloadFontOverview(), loadProjectImport()])
    }, PRELOAD_DELAY_MS)
    return () => clearTimeout(timer)
  }, [])

  const {
    githubRefInput,
    githubRepoInput,
    isLoadingGitHub,
    isLoadingLocal,
    isCreatingNewProject,
    isDraggingLocal,
    folderInputRef,
    fileInputRef,
    pendingGitHubImport,
    pendingGitHubDesignspaceImport,
    pendingLocalDesignspaceImport,
    projects,
    hasReadProjects,
    setGithubRefInput,
    setGithubRepoInput,
    setShowGitHubRefInput,
    showGitHubRefInput,
    handleCancelPendingGitHubImport,
    handleConfirmPendingGitHubImport,
    handleCancelGitHubDesignspaceImport,
    handleConfirmGitHubDesignspaceImport,
    handleCancelLocalDesignspaceImport,
    handleConfirmLocalDesignspaceImport,
    handleCreateNewProject,
    handleRenameProject,
    handleDeleteProject,
    handleLocalDragEnter,
    handleLocalDragLeave,
    handleLocalDragOver,
    handleGitHubImport,
    handleOpenProject,
    handleFolderUpload,
    handleFileUpload,
    handleDropUpload,
  } = useHomeProjects()

  return (
    <Box
      w="100%"
      minH="100dvh"
      display="flex"
      alignItems="center"
      justifyContent="center"
      px={{ base: 4, md: 8 }}
      py={{ base: 6, md: 10 }}
      bg="background"
      backgroundImage="var(--field-plus-pattern)"
      backgroundSize="26px 26px"
      backgroundRepeat="repeat"
    >
      <PendingGitHubImportModal
        importRequest={pendingGitHubImport}
        isLoading={isLoadingGitHub}
        onCancel={handleCancelPendingGitHubImport}
        onConfirm={handleConfirmPendingGitHubImport}
      />
      <DesignspaceImportChoiceModal
        candidates={pendingLocalDesignspaceImport?.candidates ?? []}
        isLoading={isLoadingLocal}
        isOpen={Boolean(pendingLocalDesignspaceImport)}
        onCancel={handleCancelLocalDesignspaceImport}
        onConfirm={handleConfirmLocalDesignspaceImport}
      />
      <DesignspaceImportChoiceModal
        candidates={
          pendingGitHubDesignspaceImport?.prepared.designspaceCandidates ?? []
        }
        isLoading={isLoadingGitHub}
        isOpen={Boolean(pendingGitHubDesignspaceImport)}
        onCancel={handleCancelGitHubDesignspaceImport}
        onConfirm={handleConfirmGitHubDesignspaceImport}
      />
      <Box
        p={{ base: 5, md: 8 }}
        borderRadius="sm"
        boxShadow="lg"
        w="100%"
        maxW="880px"
        bg="card"
        position="relative"
        _before={{
          content: '""',
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          h: '7px',
          bg: 'primary',
          borderBottom: '1px solid',
          borderColor: 'foreground',
        }}
      >
        <HomeHeader
          isCreatingNewProject={isCreatingNewProject}
          onCreateNewProject={handleCreateNewProject}
        />

        <VStack gap={6} align="stretch">
          <Grid templateColumns={{ base: '1fr', md: '1fr 1fr' }} gap={6}>
            <LocalImportCard
              folderInputRef={folderInputRef}
              fileInputRef={fileInputRef}
              isDragging={isDraggingLocal}
              isLoading={isLoadingLocal}
              onDragEnter={handleLocalDragEnter}
              onDragLeave={handleLocalDragLeave}
              onDragOver={handleLocalDragOver}
              onFolderUpload={handleFolderUpload}
              onFileUpload={handleFileUpload}
              onDropUpload={handleDropUpload}
            />

            <GitHubImportCard
              isLoading={isLoadingGitHub}
              refInput={githubRefInput}
              repoInput={githubRepoInput}
              showRefInput={showGitHubRefInput}
              onImport={handleGitHubImport}
              onRefInputChange={setGithubRefInput}
              onRepoInputChange={setGithubRepoInput}
              onToggleRefInput={() =>
                setShowGitHubRefInput((current) => !current)
              }
            />
          </Grid>

          <Separator borderColor="border" />

          <RecentProjectsList
            projects={projects}
            hasReadProjects={hasReadProjects}
            onRenameProject={handleRenameProject}
            onDeleteProject={handleDeleteProject}
            onOpenProject={handleOpenProject}
          />

          <Separator borderColor="border" />

          <HomeFooter />
        </VStack>
      </Box>
    </Box>
  )
}
