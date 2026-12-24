import { findMasterOfUfo } from '@/font/fontGuidelines'
import { listLiveNames } from '@/lib/git/contestedGlyphs'
import type { EntitySyncEntry } from '@/lib/git/entitySync'
import { listProjectUfoSources } from '@/lib/github/sync/ufoExportSources'
import type {
  SyncConflict,
  SyncConflictResolution,
} from '@/lib/github/sync/types'
import type { KumikoProjectRecord } from '@/lib/project/kumikoProjectTypes'

type ConflictFile = Pick<
  EntitySyncEntry,
  'path' | 'status' | 'renamedFrom' | 'upstreamName' | 'formerName'
> & { glyphName: string | null }

export const glyphNameOf = ({ entity }: Pick<EntitySyncEntry, 'entity'>) =>
  entity.kind === 'glyph' ? entity.name : null

const toConflictFile = (entry: EntitySyncEntry) => ({
  ...entry,
  glyphName: glyphNameOf(entry),
})

interface ConflictGroup<T extends ConflictFile> {
  key: string
  glyphNames: string[]
  files: T[]
}

// Glyphs that swapped files are one group: a file brings its glyph along.
const groupConflicts = <T extends ConflictFile>(
  files: readonly T[]
): ConflictGroup<T>[] => {
  const parents = new Map<string, string>()
  const rootOf = (name: string) => {
    let root = name
    for (let next = parents.get(root); next; next = parents.get(root)) {
      root = next
    }
    return root
  }
  const join = (left: string, right: string | null | undefined) => {
    if (!right) return
    const [a, b] = [rootOf(left), rootOf(right)]
    if (a !== b) parents.set(a, b)
  }
  for (const file of files) {
    if (file.glyphName === null) continue
    join(file.glyphName, file.renamedFrom)
    if (file.status !== 'conflict') continue
    join(file.glyphName, file.upstreamName)
    join(file.glyphName, file.formerName)
  }
  const groups = new Map<string, ConflictGroup<T>>()
  for (const file of files) {
    if (file.status !== 'conflict') continue
    const name = file.glyphName
    // A glyph has one production name, so its masters cannot be told apart.
    const isLib = file.path.endsWith('/lib.plist')
    const key =
      name === null
        ? `file:${isLib ? 'lib.plist' : file.path}`
        : `glyph:${rootOf(name)}`
    const group = groups.get(key) ?? { key, glyphNames: [], files: [] }
    groups.set(key, group)
    group.files.push(file)
    if (name !== null && !group.glyphNames.includes(name)) {
      group.glyphNames.push(name)
    }
  }
  return [...groups.values()]
}

// A glyph stays undecided until all its files have the same choice.
export const settleResolutions = (
  files: readonly ConflictFile[],
  resolutions: Record<string, SyncConflictResolution> = {}
) => {
  const settled = { ...resolutions }
  if (Object.keys(settled).length === 0) return settled
  for (const group of groupConflicts(files)) {
    const [choice, ...others] = new Set(
      group.files.map(({ path }) => resolutions[path])
    )
    if (choice === undefined || others.length > 0) {
      group.files.forEach(({ path }) => delete settled[path])
    }
  }
  return settled
}

const isGone = (
  entries: readonly EntitySyncEntry[],
  side: 'localOid' | 'remoteOid'
) => entries.every((entry) => entry.substitute || entry[side] === null)

// What a contributor decides, one item per glyph.
export const describeConflicts = (input: {
  project: KumikoProjectRecord | undefined
  entries: readonly EntitySyncEntry[]
  // Without one nothing says who changed what.
  hasCommonBase: boolean
}): SyncConflict[] => {
  if (!input.entries.some(({ status }) => status === 'conflict')) return []
  const { project } = input
  const groups = groupConflicts(input.entries.map(toConflictFile)).sort(
    (left, right) => (left.key < right.key ? -1 : 1)
  )
  const conflicting = new Set(groups.flatMap(({ glyphNames }) => glyphNames))
  const upstreamNames = new Set<string>()
  const liveNames = listLiveNames(input.entries)
  const entriesByName = new Map<string, EntitySyncEntry[]>()
  for (const entry of input.entries) {
    const name = glyphNameOf(entry)
    if (name === null) continue
    if (entry.remoteOid !== null && !entry.substitute) {
      upstreamNames.add(entry.upstreamName ?? entry.renamedFrom ?? name)
    }
    if (conflicting.has(name)) {
      entriesByName.set(name, [...(entriesByName.get(name) ?? []), entry])
    }
  }
  const sources = Object.values(project?.sources ?? {})
  const masters = (project ? listProjectUfoSources(project) : [])
    .map(({ ufoId, relativePath }) => {
      const master = findMasterOfUfo(project?.sources, ufoId)
      const fileName = relativePath.slice(relativePath.lastIndexOf('/') + 1)
      return {
        prefix: `${relativePath}/`,
        name: master?.name ?? fileName.replace(/\.ufo$/i, ''),
        rank: master ? sources.indexOf(master) : sources.length,
      }
    })
    .sort((left, right) => left.rank - right.rank)
  return groups.map(({ key, glyphNames, files }): SyncConflict => {
    const entries =
      glyphNames.length === 0
        ? files
        : glyphNames.flatMap((name) => entriesByName.get(name) ?? [])
    const newNames = new Map(
      files.flatMap(({ glyphName, renamedFrom, formerName }) => {
        const former = renamedFrom ?? formerName
        return former && glyphName && !liveNames.has(former)
          ? [[former, glyphName] as const]
          : []
      })
    )
    const [formerName] = newNames.keys()
    // Otherwise the file went to another glyph, and this one has a new file.
    const isRenamedThere = (file: (typeof files)[number]) =>
      file.upstreamName !== undefined &&
      !upstreamNames.has(file.glyphName!) &&
      !glyphNames.includes(file.upstreamName)
    const upstreamName = files.find(isRenamedThere)?.upstreamName
    const namesInFiles = files.flatMap((file) =>
      file.upstreamName && !isRenamedThere(file) ? [file.upstreamName] : []
    )
    const here = formerName
      ? 'renamed'
      : isGone(entries, 'localOid')
        ? 'deleted'
        : 'changed'
    const upstream = upstreamName
      ? 'renamed'
      : isGone(entries, 'remoteOid')
        ? 'deleted'
        : 'changed'
    const differing = entries.filter(
      ({ localOid, remoteOid }) => localOid !== remoteOid
    )
    const areMastersKnown =
      glyphNames.length > 0 && masters.length > 1 && input.hasCommonBase
    return {
      key,
      paths: files.map(({ path }) => path),
      glyphNames: [
        ...new Set(
          [...glyphNames, ...namesInFiles].map(
            (name) => newNames.get(name) ?? name
          )
        ),
      ],
      here,
      upstream,
      ...(formerName ? { formerName } : {}),
      ...(upstreamName ? { upstreamName } : {}),
      masters: areMastersKnown
        ? masters.flatMap(({ prefix, name }) => {
            const own = differing.filter(({ path }) => path.startsWith(prefix))
            const isChangedHere = own.some(
              ({ baseOid, localOid, status, keptDrawing }) =>
                localOid !== baseOid &&
                (status !== 'remoteModified' || keptDrawing !== undefined)
            )
            const isChangedUpstream = own.some(
              ({ baseOid, remoteOid }) => remoteOid !== baseOid
            )
            return isChangedHere || isChangedUpstream
              ? [{ name, isChangedHere, isChangedUpstream }]
              : []
          })
        : [],
      isPartial:
        here === 'changed' &&
        upstream === 'changed' &&
        differing.some(({ status }) => status !== 'conflict'),
    }
  })
}
