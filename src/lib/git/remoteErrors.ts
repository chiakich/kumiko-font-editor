// Apart from the git stack, so that telling these errors apart loads none of it.
export const REMOTE_UNREACHABLE_MESSAGE =
  '連不上 GitHub，請檢查網路後再試一次。修改都還在這台裝置上。'

// One we know the reason of. The git folder has no part in it.
export class ExpectedSyncError extends Error {}

export class RemoteUnreachableError extends ExpectedSyncError {
  constructor(cause: unknown) {
    super(REMOTE_UNREACHABLE_MESSAGE, { cause })
    this.name = 'RemoteUnreachableError'
  }
}

export class RemoteRefusedError extends ExpectedSyncError {
  override name = 'RemoteRefusedError'
}

export class RemoteBranchMissingError extends ExpectedSyncError {
  constructor(repo: string, branch: string) {
    super(`在 GitHub 上找不到「${repo}」的「${branch}」。`)
    this.name = 'RemoteBranchMissingError'
  }
}
