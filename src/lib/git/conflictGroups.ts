import { findMasterOfUfo } from '@/font/fontGuidelines'
import type { EntitySyncEntry } from '@/lib/git/entitySync'
import { listProjectUfoSources } from '@/lib/github/sync/ufoExportSources'
import type {
  SyncConflict,
  SyncConflictResolution,
} from '@/lib/github/sync/types'
import type { KumikoProjectRecord } from '@/lib/project/kumikoProjectTypes'

type ConflictFile = Pick<
  EntitySyncEntry,
  | 'path'
  | 'status'
  | 'renamedFrom'
  | 'upstreamName'
  | 'formerName'
  | 'followsPath'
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

// All conflicting files of a glyph. Glyphs that swapped files are one group:
// a file taken from one side brings the other glyph along.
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
  const nameByPath = new Map(
    files.map(({ path, glyphName }) => [path, glyphName])
  )
  for (const file of files) {
    if (file.glyphName === null) continue
    join(file.glyphName, file.renamedFrom)
    if (file.status === 'conflict') {
      join(file.glyphName, file.upstreamName)
      join(file.glyphName, file.formerName)
    }
    if (file.followsPath) {
      join(file.glyphName, nameByPath.get(file.followsPath))
    }
  }
  const groups = new Map<string, ConflictGroup<T>>()
  for (const file of files) {
    if (file.status !== 'conflict') continue
    const name = file.glyphName
    const key = name === null ? `file:${file.path}` : `glyph:${rootOf(name)}`
    const group = groups.get(key) ?? { key, glyphNames: [], files: [] }
    groups.set(key, group)
    group.files.push(file)
    if (name !== null && !group.glyphNames.includes(name)) {
      group.glyphNames.push(name)
    }
  }
  return [...groups.values()]
}

// The files of a glyph only make sense together. Where the choices for them
// differ or do not cover all of them, the glyph stays undecided.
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
  const nameByPath = new Map(
    input.entries.map((entry) => [entry.path, glyphNameOf(entry)])
  )
  const newNames = new Map<string, string>()
  const entriesByName = new Map<string, EntitySyncEntry[]>()
  for (const entry of input.entries) {
    const formerName = entry.renamedFrom ?? entry.formerName
    if (formerName) {
      newNames.set(formerName, glyphNameOf(entry)!)
    }
    const name = nameByPath.get(entry.followsPath ?? entry.path) ?? null
    if (name !== null && conflicting.has(name)) {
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
    const formerName =
      files.find(({ renamedFrom }) => renamedFrom)?.renamedFrom ??
      files.find((file) => file.formerName)?.formerName ??
      glyphNames.find((name) => newNames.has(name))
    const upstreamName = files.find((file) => file.upstreamName)?.upstreamName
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
        ...new Set(glyphNames.map((name) => newNames.get(name) ?? name)),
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
        differing.some(
          ({ status, followsPath }) => status !== 'conflict' && !followsPath
        ),
    }
  })
}
