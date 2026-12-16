import type { GitHubForkStatus } from '@/lib/github/githubAuth'

export const isMissingGitHubTokenError = (message: string) =>
  /登入 GitHub/.test(message) ||
  /missing_token/.test(message) ||
  /401/.test(message)

export const getErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback

export const isExistingGitHubBranch = (
  forkStatus: GitHubForkStatus | null,
  branchName: string
) => Boolean(branchName.trim() && forkStatus?.branches.includes(branchName))

export const resolveGitHubBranchSelection = (
  forkStatus: GitHubForkStatus,
  requestedBranch?: string
) => requestedBranch?.trim() || forkStatus.selectedBranch || ''

// Git refuses some names a glyph may have, such as `.notdef`.
const toBranchSegment = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/(\.lock)+$/, '')
    .replace(/^[.-]+|[.-]+$/g, '')

export const buildSuggestedGitHubBranchName = (glyphNames: string[]) =>
  `kumiko/${
    toBranchSegment(glyphNames.slice(0, 2).join('-')) || `patch-${Date.now()}`
  }`
