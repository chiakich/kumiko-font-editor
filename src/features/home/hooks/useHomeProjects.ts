import { useCallback, useMemo, useState } from 'react'
import {
  sanitizeGlyphEditTimes,
  UFO_GLYPH_EDIT_TIMES_KEY,
} from '@/lib/glyph/glyphEditTimes'
import {
  listExportDirtyKumikoGlyphIds,
  loadKumikoUiValue,
} from '@/lib/project/kumikoProjectPersistence'
import { useStore } from '@/store'
import { useGitHubImport } from '@/features/home/hooks/useGitHubImport'
import { useLocalImport } from '@/features/home/hooks/useLocalImport'
import {
  type LoadedKumikoProject,
  useProjectList,
} from '@/features/home/hooks/useProjectList'
import { createNewBlankProject } from '@/features/home/utils/createNewProject'
import { requestAddGlyphModalForNewProject } from '@/features/common/navigation/newProjectIntent'
import { useTranslation } from 'react-i18next'

export function useHomeProjects() {
  const { t } = useTranslation()
  const [isCreatingNewProject, setIsCreatingNewProject] = useState(false)
  const loadProjectState = useStore((state) => state.loadProjectState)
  const hydratePersistedLocalChanges = useStore(
    (state) => state.hydratePersistedLocalChanges
  )
  const {
    projects,
    hasReadProjects,
    upsertProjectSummary,
    openProject,
    renameProject,
    deleteProject,
  } = useProjectList()

  const restorePersistedUfoChanges = useCallback(
    async (projectId: string) => {
      const dirtyGlyphIds = await listExportDirtyKumikoGlyphIds(projectId)
      const glyphEditTimes = sanitizeGlyphEditTimes(
        await loadKumikoUiValue(projectId, UFO_GLYPH_EDIT_TIMES_KEY)
      )
      hydratePersistedLocalChanges(dirtyGlyphIds, [], glyphEditTimes)
    },
    [hydratePersistedLocalChanges]
  )

  const loadImportedProject = useCallback(
    async (project: LoadedKumikoProject) => {
      loadProjectState(
        project.id,
        project.title,
        project.fontData,
        project.projectMetadata,
        project.projectSourceFormat,
        project.projectRoundTripFormat,
        project.projectUiState
      )

      await restorePersistedUfoChanges(project.id)
    },
    [loadProjectState, restorePersistedUfoChanges]
  )

  const importHandlers = useMemo(
    () => ({
      onProjectImported: loadImportedProject,
      onProjectSummarySaved: upsertProjectSummary,
    }),
    [loadImportedProject, upsertProjectSummary]
  )

  const localImport = useLocalImport(importHandlers)
  const githubImport = useGitHubImport(importHandlers)

  const handleCreateNewProject = async () => {
    if (isCreatingNewProject) {
      return
    }

    setIsCreatingNewProject(true)
    try {
      const createdProject = await createNewBlankProject(
        t('home.untitledNewProject')
      )
      upsertProjectSummary(createdProject.summary)
      requestAddGlyphModalForNewProject(createdProject.id)
      loadProjectState(
        createdProject.id,
        createdProject.title,
        createdProject.fontData,
        createdProject.projectMetadata,
        createdProject.projectSourceFormat,
        createdProject.projectRoundTripFormat
      )
    } catch (err) {
      console.error(err)
      alert(err instanceof Error ? err.message : t('home.createFailed'))
    } finally {
      setIsCreatingNewProject(false)
    }
  }

  const handleOpenProject = async (project: (typeof projects)[number]) => {
    try {
      const loadedProject = await openProject(project)
      if (!loadedProject) {
        return
      }

      await loadImportedProject(loadedProject)
    } catch (err) {
      console.error(err)
      alert(err instanceof Error ? err.message : t('home.openFailed'))
    }
  }

  const handleRenameProject = async (id: string, title: string) => {
    const trimmed = title.trim()
    if (!trimmed) {
      return
    }
    try {
      await renameProject(id, trimmed)
    } catch (err) {
      console.error(err)
      alert(t('home.renameFailed'))
    }
  }

  const handleDeleteProject = async (id: string, event: React.MouseEvent) => {
    event.stopPropagation()
    if (window.confirm(t('home.confirmDelete'))) {
      try {
        await deleteProject(id)
      } catch (err) {
        console.error(err)
        alert(t('home.deleteFailed'))
      }
    }
  }

  return {
    ...githubImport,
    ...localImport,
    isCreatingNewProject,
    projects,
    hasReadProjects,
    handleCreateNewProject,
    handleRenameProject,
    handleDeleteProject,
    handleOpenProject,
  }
}
