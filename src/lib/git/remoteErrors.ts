// Apart from the git stack, so that telling these errors apart loads none of it.
export const REMOTE_UNREACHABLE_MESSAGE =
  '連不上 GitHub，請檢查網路後再試一次。修改都還在這台裝置上。'

export class RemoteUnreachableError extends Error {
  constructor(cause: unknown) {
    super(REMOTE_UNREACHABLE_MESSAGE, { cause })
    this.name = 'RemoteUnreachableError'
  }
}

export class RemoteRefusedError extends Error {
  override name = 'RemoteRefusedError'
}
