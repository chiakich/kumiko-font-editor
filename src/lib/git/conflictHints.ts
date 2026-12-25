import { glyphNameOf } from '@/lib/git/conflictGroups'
import type { EntitySyncEntry } from '@/lib/git/entitySync'
import { readText } from '@/lib/git/localChanges'
import type { GitWorktree } from '@/lib/git/worktree'
import type {
  SyncConflict,
  SyncConflictResolution,
} from '@/lib/github/sync/types'

// Hints are not worth keeping anyone waiting for.
const MAX_FILES_READ = 600

const CHOICES: SyncConflictResolution[] = ['keepLocal', 'takeRemote']

const withoutName = (glif: string) =>
  glif.replace(/(<glyph\b[^>]*?)\sname="[^"]*"/, '$1')

// What has to be the same in all masters to interpolate between them.
const describeOutline = (glif: string) => {
  const contours = [...glif.matchAll(/<contour\b[^>]*>([^]*?)<\/contour>/g)]
  const components = [...glif.matchAll(/<component\b[^>]*?\sbase="([^"]*)"/g)]
  return JSON.stringify([
    contours.map(([, points]) =>
      [...points!.matchAll(/<point\b[^>]*>/g)].map(
        ([point]) => point.match(/\stype="(\w+)"/)?.[1] ?? 'offcurve'
      )
    ),
    components.map(([, base]) => base),
  ])
}

const oidAfter = (entry: EntitySyncEntry, choice: SyncConflictResolution) => {
  const isTheirs =
    entry.status === 'conflict'
      ? choice === 'takeRemote'
      : entry.status.startsWith('remote') && entry.keptDrawing !== 'ours'
  return isTheirs ? entry.remoteOid : entry.localOid
}

export const addConflictHints = async (input: {
  worktree: GitWorktree
  conflicts: SyncConflict[]
  entries: readonly EntitySyncEntry[]
  // Where the masters have their glyphs, backgrounds left out.
  masterDirs: ReadonlySet<string>
}): Promise<SyncConflict[]> => {
  const { worktree, conflicts, entries, masterDirs } = input
  const cache = {}
  let readCount = 0
  const read = async (oid: string) => {
    readCount += 1
    return readText(worktree, oid, cache)
  }
  const isOutline = ({ path }: EntitySyncEntry) =>
    masterDirs.has(path.slice(0, path.lastIndexOf('/') + 1))

  const goneNames = new Set(
    conflicts
      .filter(({ upstream }) => upstream === 'deleted')
      .flatMap(({ glyphNames }) => glyphNames)
  )
  const partialNames = new Set(
    conflicts
      .filter(({ isPartial }) => isPartial)
      .flatMap(({ glyphNames }) => glyphNames)
  )
  if (goneNames.size === 0 && partialNames.size === 0) return conflicts

  const goneFiles = new Map<string, EntitySyncEntry>()
  const partialFiles = new Map<string, EntitySyncEntry[]>()
  const addedFiles: EntitySyncEntry[] = []
  for (const entry of entries) {
    const name = glyphNameOf(entry)
    if (name === null || entry.substitute || !isOutline(entry)) continue
    if (goneNames.has(name) && entry.baseOid && !goneFiles.has(name)) {
      goneFiles.set(name, entry)
    }
    if (partialNames.has(name)) {
      partialFiles.set(name, [...(partialFiles.get(name) ?? []), entry])
    }
    if (entry.status === 'remoteAdded') addedFiles.push(entry)
  }

  const newNames = new Map<string, string>()
  if (goneFiles.size > 0 && addedFiles.length <= MAX_FILES_READ) {
    for (const entry of addedFiles) {
      newNames.set(
        withoutName(await read(entry.remoteOid!)),
        glyphNameOf(entry)!
      )
    }
  }

  const hinted: SyncConflict[] = []
  for (const conflict of conflicts) {
    const [name] = conflict.glyphNames
    const hint = { ...conflict }
    hinted.push(hint)
    if (name === undefined || readCount > MAX_FILES_READ * 2) continue
    const gone = goneFiles.get(name)
    if (conflict.upstream === 'deleted' && gone && newNames.size > 0) {
      const newName = newNames.get(withoutName(await read(gone.baseOid!)))
      if (newName) hint.mayBeCalled = newName
    }
    const files = partialFiles.get(name) ?? []
    if (!conflict.isPartial || conflict.glyphNames.length > 1) continue
    const canInterpolate = async (oids: (string | null)[]) => {
      const outlines = await Promise.all(
        oids.flatMap((oid) => (oid ? [read(oid).then(describeOutline)] : []))
      )
      return new Set(outlines).size < 2
    }
    if (
      !(await canInterpolate(files.map(({ localOid }) => localOid))) ||
      !(await canInterpolate(files.map(({ remoteOid }) => remoteOid)))
    ) {
      continue
    }
    const breaking: SyncConflictResolution[] = []
    for (const choice of CHOICES) {
      const oids = files.map((entry) => oidAfter(entry, choice))
      if (!(await canInterpolate(oids))) breaking.push(choice)
    }
    if (breaking.length > 0) hint.breaksInterpolation = breaking
  }
  return hinted
}
