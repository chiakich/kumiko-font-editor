import type { EntitySyncEntry } from '@/lib/git/entitySync'
import type { ListedTree } from '@/lib/git/ufoListings'
import type { SyncConflictResolution } from '@/lib/github/sync/types'

type GlyphEntry = EntitySyncEntry & { entity: { kind: 'glyph'; name: string } }

const isGlyphEntry = (entry: EntitySyncEntry): entry is GlyphEntry =>
  entry.entity.kind === 'glyph'

const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)

export const listLiveNames = (entries: readonly EntitySyncEntry[]) =>
  new Set(
    entries.flatMap(({ entity, localOid, substitute }) =>
      entity.kind === 'glyph' && localOid !== null && !substitute
        ? [entity.name]
        : []
    )
  )

// Files move or change their glyph, so what is one decision is told by name.
export const markContestedGlyphs = (
  entries: readonly EntitySyncEntry[],
  trees: { base: ListedTree; head: ListedTree; remote: ListedTree },
  // Glyphs with a change of ours that no file of theirs shows.
  changedElsewhere: ReadonlySet<string>,
  // Files whose glyph upstream only gave another name.
  renamedPaths: ReadonlySet<string>
) => {
  const isUntouchedHere =
    changedElsewhere.size === 0 &&
    entries.every(
      ({ status, baseOid, localOid }) =>
        status !== 'conflict' && localOid === baseOid
    )
  if (isUntouchedHere) return
  const { base, head, remote } = trees
  const glyphEntries = entries.filter(isGlyphEntry)
  const nameHere = ({ entity, localOid }: GlyphEntry) =>
    localOid === null ? undefined : entity.name
  const nameThere = ({ entity, path, remoteOid }: GlyphEntry) =>
    remoteOid === null
      ? undefined
      : (remote.nameByPath.get(path) ?? entity.name)
  const formerNameOf = ({ entity, path, localOid, substitute }: GlyphEntry) => {
    const name = base.nameByPath.get(path)
    return localOid === null || substitute || name === entity.name
      ? undefined
      : name
  }
  const isRemoteChange = ({ status }: GlyphEntry) => status.startsWith('remote')

  const liveNames = listLiveNames(entries)
  const remoteNames = new Set<string>()
  const entryHere = new Map<string, GlyphEntry>()
  const entryThere = new Map<string, GlyphEntry>()
  const editedNames = new Set(changedElsewhere)
  // Renamed here, in a file that upstream has dropped or given to another glyph.
  const uprootedNames = new Set<string>()
  for (const entry of glyphEntries) {
    const [here, there] = [nameHere(entry), nameThere(entry)]
    if (entry.localOid !== entry.baseOid) editedNames.add(entry.entity.name)
    if (entry.substitute) continue
    const formerName = formerNameOf(entry)
    if (formerName !== undefined && formerName !== there) {
      uprootedNames.add(entry.entity.name)
    }
    const isOwnFile =
      here !== undefined ||
      // A drawing removed here still has a place that upstream can move.
      base.nameByPath.get(entry.path) === entry.entity.name
    const key = `${dirOf(entry.path)}${entry.entity.name}`
    if (isOwnFile && (here !== undefined || !entryHere.has(key))) {
      entryHere.set(key, entry)
    }
    if (there !== undefined) {
      entryThere.set(`${dirOf(entry.path)}${there}`, entry)
      remoteNames.add(there)
    }
  }

  // Gone here, and the name went to another glyph.
  const replacedNames = new Set(
    glyphEntries.flatMap((entry) => {
      const name = base.nameByPath.get(entry.path)
      const key = `${dirOf(entry.path)}${name}`
      const own = entryHere.get(key)
      if (name === undefined || entry.substitute) return []
      if (!own || own === entry) return []
      const isNew = entry.localOid === null || !base.nameByPath.has(own.path)
      return isNew && own !== entryThere.get(key) ? [name] : []
    })
  )

  let knownNames: Set<string> | undefined
  // A name that only we ever sent is free for a glyph of theirs.
  const isKnown = (name: string) => {
    knownNames ??= new Set([
      ...base.nameByPath.values(),
      ...[...remote.nameByPath].flatMap(([path, item]) =>
        head.nameByPath.get(path) === item ? [item] : []
      ),
    ])
    return knownNames.has(name)
  }
  const sentNames = new Set(head.nameByPath.values())
  const isRemovedHere = (name: string) =>
    !liveNames.has(name) && (sentNames.has(name) || isKnown(name))
  const isDropped = (name: string) =>
    !remoteNames.has(name) && (uprootedNames.has(name) || isKnown(name))

  let baseKeys: Set<string> | undefined
  const isNewIn = (dir: string, name: string) => {
    baseKeys ??= new Set(
      [...base.nameByPath].map(([path, item]) => `${dirOf(path)}${item}`)
    )
    return !baseKeys.has(`${dir}${name}`)
  }

  // Upstream gave the file to a new glyph and moved this one to a new file.
  const movedToOf = (entry: GlyphEntry) => {
    const { entity, path } = entry
    const other = entryThere.get(`${dirOf(path)}${entity.name}`)
    return other !== entry &&
      other?.localOid === null &&
      entryHere.get(`${dirOf(path)}${entity.name}`) === entry
      ? other.path
      : undefined
  }
  // New glyphs of theirs that stay out where the file goes our way.
  const takenOverNames = new Set(
    glyphEntries.flatMap((entry) => {
      const there = nameThere(entry)
      return !entry.substitute &&
        there !== undefined &&
        there !== entry.entity.name &&
        !liveNames.has(there) &&
        !movedToOf(entry)
        ? [there]
        : []
    })
  )

  const isContested = (entry: GlyphEntry) => {
    const { entity, status, substitute } = entry
    if (status === 'conflict') return true
    if (!isRemoteChange(entry)) return false
    if (substitute) {
      return status === 'remoteDeleted' && editedNames.has(entity.name)
    }
    const there = nameThere(entry)
    if (there !== entity.name && editedNames.has(entity.name)) return true
    if (there === undefined) return false
    if (replacedNames.has(there)) return true
    if (isRemovedHere(there)) return !renamedPaths.has(entry.path)
    // A new glyph here whose name upstream has in a file named differently.
    const own = entryHere.get(`${dirOf(entry.path)}${there}`)
    return (
      own !== undefined &&
      own !== entry &&
      own.localOid !== entry.remoteOid &&
      (own.baseOid === null || isNewIn(dirOf(entry.path), there))
    )
  }

  // Whether taking the glyph from the other side changes what this file is.
  const isBound = (entry: GlyphEntry) => {
    const { path, baseOid, localOid, remoteOid, substitute } = entry
    const [here, there] = [nameHere(entry), nameThere(entry)]
    // Only we changed it: a glyph removed or renamed, which comes back whole.
    const isOnlyOurs =
      remoteOid !== null &&
      remoteOid === baseOid &&
      !replacedNames.has(there!) &&
      (here === undefined || (!liveNames.has(there!) && !remoteNames.has(here)))
    if (localOid === remoteOid || isOnlyOurs) return false
    if (here !== undefined && isDropped(here)) return true
    if (substitute) return false
    if (there !== undefined && takenOverNames.has(there)) return true
    if (there !== undefined && replacedNames.has(there)) return true
    // New on both sides, so nothing in it has a common origin.
    if (there !== undefined && liveNames.has(there) && !isKnown(there)) {
      return true
    }
    const dir = dirOf(path)
    const isMoved = (name: string | undefined) => {
      const [own, other] = [entryHere, entryThere].map((entryOf) =>
        entryOf.get(`${dir}${name}`)
      )
      return own !== undefined && other !== undefined && own !== other
    }
    return isMoved(here) || isMoved(there)
  }

  const namesOf = (entry: GlyphEntry) =>
    entry.substitute
      ? [entry.entity.name]
      : [entry.entity.name, nameThere(entry) ?? entry.entity.name]

  const contested = glyphEntries.filter(isContested)
  if (contested.length > 0) {
    const boundByName = new Map<string, GlyphEntry[]>()
    for (const entry of glyphEntries.filter(isBound)) {
      for (const name of namesOf(entry)) {
        boundByName.set(name, [...(boundByName.get(name) ?? []), entry])
      }
    }
    const queue = new Set(contested)
    for (const entry of queue) {
      for (const name of namesOf(entry)) {
        boundByName.get(name)?.forEach((other) => queue.add(other))
        boundByName.delete(name)
      }
    }
    for (const entry of queue) {
      entry.status = 'conflict'
      delete entry.keptDrawing
      if (entry.substitute || entry.renamedFrom) continue
      const [there, formerName] = [nameThere(entry), formerNameOf(entry)]
      const isNewOnBothSides =
        there !== undefined && liveNames.has(there) && !isKnown(there)
      const own = entryHere.get(`${dirOf(entry.path)}${there}`)
      // Deleted and sent, then made again in the file it had.
      const isMadeAgain =
        own !== undefined &&
        own !== entry &&
        own.baseOid === null &&
        base.nameByPath.get(own.path) === there
      if (isNewOnBothSides || isMadeAgain || replacedNames.has(there!)) {
        entry.isOtherGlyph = true
      }
      if (there !== undefined && there !== entry.entity.name) {
        entry.upstreamName = there
        const isNew = !liveNames.has(there) && !isRemovedHere(there)
        const movedTo = movedToOf(entry)
        if (movedTo && isNew && !takenOverNames.has(there)) {
          entry.movedTo = movedTo
        } else {
          entry.isOtherGlyph = true
        }
      }
      if (formerName !== undefined) entry.formerName = formerName
    }
  }

  for (const entry of glyphEntries) {
    if (entry.substitute) continue
    const there = nameThere(entry)
    if (there !== undefined && isRemovedHere(there)) entry.returningName = there
  }
}

const isTaken = (
  { path, status }: EntitySyncEntry,
  resolutions: Record<string, string>
) =>
  status === 'conflict'
    ? resolutions[path] === 'takeRemote'
    : status.startsWith('remote')

export interface SettledNames {
  // Gone here, and back from upstream.
  returned: ReadonlySet<string>
  // Kept here although upstream has dropped them.
  kept: ReadonlySet<string>
  // Upstream has them, and this side turned them down.
  refused: ReadonlySet<string>
  // Mine as long as nobody decided.
  choices: ReadonlyMap<string, SyncConflictResolution>
  // Not the same glyph on both sides, so nothing of the other side fits.
  others: ReadonlySet<string>
}

export const NO_SETTLED_NAMES: SettledNames = {
  returned: new Set(),
  kept: new Set(),
  refused: new Set(),
  choices: new Map(),
  others: new Set(),
}

// What a set of answers means for the lists of names in lib.plist.
export const settleNames = (
  entries: readonly EntitySyncEntry[],
  resolutions: Record<string, SyncConflictResolution>
): SettledNames => {
  const [returned, kept, refused, others] = [
    new Set<string>(),
    new Set<string>(),
    new Set<string>(),
    new Set<string>(),
  ]
  const choices = new Map<string, SyncConflictResolution>()
  const liveNames = listLiveNames(entries)
  const remoteNames = new Set<string>()
  for (const entry of entries.filter(isGlyphEntry)) {
    const { entity, path, remoteOid, renamedFrom, returningName, status } =
      entry
    if (entry.substitute) continue
    if (status === 'conflict') {
      const choice = resolutions[path] ?? 'keepLocal'
      choices.set(entity.name, choice)
      if (entry.upstreamName) choices.set(entry.upstreamName, choice)
      if (entry.isOtherGlyph) {
        others.add(entity.name).add(entry.upstreamName ?? entity.name)
      }
    }
    if (remoteOid !== null) {
      const there = entry.upstreamName ?? renamedFrom ?? entity.name
      remoteNames.add(there)
      if (
        !entry.movedTo &&
        !liveNames.has(there) &&
        resolutions[path] === 'keepLocal'
      ) {
        refused.add(there)
      }
    }
    if (returningName && isTaken(entry, resolutions)) {
      returned.add(returningName)
    }
    if (
      status === 'conflict' &&
      entry.localOid !== null &&
      !isTaken(entry, resolutions)
    ) {
      kept.add(entity.name)
    }
  }
  remoteNames.forEach((name) => kept.delete(name))
  return { returned, kept, refused, choices, others }
}
