import type { KerningGroup } from '@/domain'
import { parseUfoKerning } from '@/lib/fontFormats/ufoKerning'

type Plist = Record<string, unknown>

export interface PulledFile {
  isTaken: boolean
  // What the merge base says, or null when a pull replaces everything.
  base: Plist | null
  // What was sent last from here.
  head: Plist
  // What the file says after the pull, apart from unsent edits.
  next: Plist
}

export interface PulledMaster extends PulledFile {
  ufoId: string
  // What the project knows this master by.
  former: Plist
  isAddedMaster?: boolean
}

const isSame = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right)

const isChanged = ({ isTaken, base, next }: PulledFile, key: string) =>
  isTaken && !isSame(base?.[key], next[key])

// A master follows the default one where both say the same. Unsent edits reach
// it that way, so only a value changed upstream can end that.
export const pullFontInfos = (
  [first, ...others]: PulledMaster[],
  projectFontInfo: Plist
): Map<string, Plist> => {
  if (!first.base) {
    return new Map([first, ...others].map(({ ufoId, next }) => [ufoId, next]))
  }
  const nextFirst = first.isTaken ? first.next : projectFontInfo
  const pull = (master: PulledMaster) => {
    const { former, isTaken, next, isAddedMaster } = master
    const stated = isTaken ? next : former
    const valueOf = (key: string) => {
      // Masters have guides of their own, however alike they may be.
      if (key === 'guidelines') return stated[key]
      const isFollowing =
        isSame(former[key], first.former[key]) ||
        (isAddedMaster && former[key] === undefined)
      if (isChanged(first, key) || isChanged(master, key)) {
        return next[key] ?? (isAddedMaster ? former[key] : undefined)
      }
      return isFollowing ? nextFirst[key] : stated[key]
    }
    return Object.fromEntries(
      Object.keys({ ...stated, ...next, ...nextFirst })
        .map((key) => [key, valueOf(key)] as const)
        .filter(([, value]) => value !== undefined)
    )
  }
  return new Map([
    [first.ufoId, nextFirst],
    ...others.map((master) => [master.ufoId, pull(master)] as const),
  ])
}

// Every master can have groups of its own. As in an import, the first one that
// has a group says what is in it. The ids of all groups are their keys here.
export const pullKerningGroups = (
  files: PulledFile[],
  projectGroups: KerningGroup[]
): KerningGroup[] => {
  const pulled = new Map<string, KerningGroup>()
  for (const { isTaken, next } of files) {
    const groups = isTaken
      ? parseUfoKerning(next, {}).kerningGroups
      : projectGroups.filter(({ id }) => id in next)
    for (const group of groups) {
      if (!pulled.has(group.id)) pulled.set(group.id, group)
    }
  }
  const isUnsent = ({ id }: KerningGroup) =>
    !files[0].isTaken &&
    !pulled.has(id) &&
    files.every(({ base, head }) => base && !(id in base) && !(id in head))
  return [...pulled.values(), ...projectGroups.filter(isUnsent)]
}
