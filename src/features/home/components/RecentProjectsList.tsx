import {
  Box,
  Button,
  Heading,
  HStack,
  Input,
  Text,
  VStack,
} from '@chakra-ui/react'
import { useState } from 'react'
import type { KumikoProjectSummary } from '@/lib/project/projectTypes'
import type { ProjectOpenHandler } from '@/features/home/types'
import { useTranslation } from 'react-i18next'

interface RecentProjectsListProps {
  projects: KumikoProjectSummary[]
  hasReadProjects: boolean
  onRenameProject: (id: string, title: string) => void | Promise<void>
  onDeleteProject: (id: string, event: React.MouseEvent) => void
  onOpenProject: ProjectOpenHandler
}

export function RecentProjectsList({
  projects,
  hasReadProjects,
  onRenameProject,
  onDeleteProject,
  onOpenProject,
}: RecentProjectsListProps) {
  const { t } = useTranslation()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')

  const startEditing = (project: KumikoProjectSummary) => {
    setEditingId(project.id)
    setEditingTitle(project.title)
  }

  const cancelEditing = () => {
    setEditingId(null)
    setEditingTitle('')
  }

  const commitEditing = async () => {
    if (!editingId) {
      return
    }
    await onRenameProject(editingId, editingTitle)
    cancelEditing()
  }

  return (
    <Box>
      <Heading size="sm" mb={4}>
        {t('home.recentProjectsTitle')}
      </Heading>
      {projects.length === 0 ? (
        <Text fontSize="sm" color="mutedForeground" textAlign="center">
          {hasReadProjects && t('home.noRecentProjects')}
        </Text>
      ) : (
        <VStack
          align="stretch"
          gap={2}
          maxHeight={{ base: 'none', md: '300px' }}
          overflowY="auto"
        >
          {projects.map((project) => {
            const isEditing = editingId === project.id
            return (
              <HStack
                key={project.id}
                p={3}
                border="1px solid"
                borderColor="border"
                borderRadius="sm"
                justify="space-between"
                bg="background"
                wrap={{ base: 'wrap', md: 'nowrap' }}
              >
                <Box flex={{ base: '1 0 100%', md: '1' }} minW={0}>
                  {isEditing ? (
                    <Input
                      size="sm"
                      autoFocus
                      value={editingTitle}
                      placeholder={t('home.renameProjectPlaceholder')}
                      bg="card"
                      onChange={(event) => setEditingTitle(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          void commitEditing()
                        } else if (event.key === 'Escape') {
                          cancelEditing()
                        }
                      }}
                    />
                  ) : (
                    <Text fontWeight="900" fontSize="lg" truncate>
                      {project.title}
                    </Text>
                  )}
                  <Text fontSize="xs" color="mutedForeground" fontFamily="mono">
                    {project.sourceType === 'github'
                      ? `GitHub: ${project.githubSource?.owner}/${project.githubSource?.repo}${project.githubSource?.ref ? ` @ ${project.githubSource.ref}` : ''}`
                      : t('home.importedFrom', {
                          source:
                            project.sourceName ??
                            project.projectSourceFormat ??
                            'Kumiko project',
                        })}
                  </Text>
                  <Text fontSize="xs" color="mutedForeground" fontFamily="mono">
                    {new Date(project.updatedAt).toLocaleString()}
                  </Text>
                </Box>
                {isEditing ? (
                  <HStack>
                    <Button size="sm" variant="ghost" onClick={cancelEditing}>
                      {t('home.cancel')}
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => void commitEditing()}
                      disabled={!editingTitle.trim()}
                    >
                      {t('home.save')}
                    </Button>
                  </HStack>
                ) : (
                  <HStack>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => startEditing(project)}
                    >
                      {t('home.rename')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={(event) => onDeleteProject(project.id, event)}
                    >
                      {t('home.delete')}
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => void onOpenProject(project)}
                    >
                      {t('home.openProject')}
                    </Button>
                  </HStack>
                )}
              </HStack>
            )
          })}
        </VStack>
      )}
    </Box>
  )
}
