// Reading font files takes large libraries that most visits never need.
export const loadProjectImport = () =>
  import('@/features/home/utils/projectImport')

export const loadGitHubImport = () => import('@/lib/github/githubImport')
