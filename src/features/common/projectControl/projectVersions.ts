import type { GitHubForkStatus } from '@/lib/github/githubAuth'
import type { GitHubSyncTarget } from '@/lib/github/sync/types'

export interface ProjectVersionMenuProps {
  activeTarget: GitHubSyncTarget | null
  changeDrafts: GitHubSyncTarget[]
  forkStatus: GitHubForkStatus | null
  isSwitching: boolean
  onSwitchToDraft: (ref: string) => void
  onSwitchToMergeTarget: () => void
}

// The project's own version is named by its repository.
export const getActiveVersion = ({
  activeTarget,
  forkStatus,
}: ProjectVersionMenuProps) => {
  const source = forkStatus?.sourceRepo
  return activeTarget &&
    source &&
    activeTarget.owner === source.owner &&
    activeTarget.repo === source.repo
    ? `${source.fullName} · ${activeTarget.ref}`
    : activeTarget?.ref
}
