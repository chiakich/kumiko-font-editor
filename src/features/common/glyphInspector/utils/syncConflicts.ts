import type { SyncConflict, SyncConflictResolution } from '@/lib/github/sync'

type Resolutions = Record<string, SyncConflictResolution>

export const withConflictChoice = (
  resolutions: Resolutions,
  { paths }: Pick<SyncConflict, 'paths'>,
  resolution: SyncConflictResolution
): Resolutions => ({
  ...resolutions,
  ...Object.fromEntries(paths.map((path) => [path, resolution])),
})

// A file that joined the conflict after the choice was not part of it.
export const choiceForConflict = (
  { paths }: Pick<SyncConflict, 'paths'>,
  resolutions: Resolutions
) => {
  const choice = resolutions[paths[0] ?? '']
  return paths.every((path) => resolutions[path] === choice)
    ? choice
    : undefined
}
