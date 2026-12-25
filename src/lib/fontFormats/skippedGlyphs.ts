import type { FontData } from '@/domain'
import type { KumikoProjectSourceData } from '@/lib/project/kumikoProjectTypes'

export const SKIP_EXPORT_KEY = 'public.skipExportGlyphs'

type UfoSourceData = NonNullable<KumikoProjectSourceData['ufo']>
type Lib = Record<string, unknown>

export interface SkippedGlyphs {
  // Before any change made here.
  asRead: string[]
  added: Set<string>
  removed: Set<string>
}

export const listSkipped = (
  lib: Lib | null | undefined
): string[] | undefined => {
  const names = lib?.[SKIP_EXPORT_KEY]
  return Array.isArray(names)
    ? names.filter((name): name is string => typeof name === 'string')
    : undefined
}

// Compilers go by the designspace, and by the UFOs only without one.
export const readSkippedGlyphs = (
  ufo: Pick<UfoSourceData, 'designspace' | 'ufos'> | null | undefined
): string[] =>
  listSkipped(ufo?.designspace?.lib) ??
  ufo?.ufos
    ?.map(({ libExtra }) => listSkipped(libExtra))
    .find((names) => names !== undefined) ??
  []

export const listSkippedInUfos = (ufo: Pick<UfoSourceData, 'ufos'>) =>
  ufo.ufos?.flatMap(({ libExtra }) => {
    const names = listSkipped(libExtra)
    return names ? [names] : []
  }) ?? []

export const hasSkippedList = (
  ufo: Pick<UfoSourceData, 'designspace' | 'ufos'>
) =>
  listSkipped(ufo.designspace?.lib) !== undefined ||
  listSkippedInUfos(ufo).length > 0

export const hideSkippedGlyphs = (
  { glyphs }: Pick<FontData, 'glyphs'>,
  ufo: UfoSourceData | undefined
) => {
  for (const name of readSkippedGlyphs(ufo)) {
    if (Object.hasOwn(glyphs, name)) glyphs[name]!.export = false
  }
}

export const findSkippedGlyphs = (input: {
  ufo: UfoSourceData | undefined
  glyphs: ReadonlyArray<{ glyphId: string; export?: boolean }>
  // Files of bracket layers, which are hidden with their glyph.
  ownerByName: ReadonlyMap<string, string>
}): SkippedGlyphs => {
  const { ufo, glyphs, ownerByName } = input
  const asRead = readSkippedGlyphs(ufo)
  const changes = {
    asRead,
    added: new Set<string>(),
    removed: new Set<string>(),
  }
  // Older versions took every glyph for exported, or went by another list.
  if (ufo && hasSkippedList(ufo) && !ufo.areSkippedGlyphsRead) return changes
  const was = new Set(asRead)
  const present = new Map(
    glyphs.map((glyph) => [glyph.glyphId, glyph.export === false])
  )
  const isListed = (name: string) =>
    ufo?.ufos?.some(({ contents }) => Object.hasOwn(contents, name)) ?? false
  for (const [name, isHidden] of present) {
    if (isHidden && !was.has(name)) changes.added.add(name)
    if (!isHidden && was.has(name)) changes.removed.add(name)
  }
  for (const [name, owner] of ownerByName) {
    if (present.has(name)) continue
    const isHidden = present.get(owner) === true
    if (!isHidden && was.has(name) && changes.removed.has(owner)) {
      changes.removed.add(name)
    }
    if (
      isHidden &&
      !was.has(name) &&
      (changes.added.has(owner) || !isListed(name))
    ) {
      changes.added.add(name)
    }
  }
  // A name that was never a file here is for other programs to understand.
  for (const name of asRead) {
    if (!present.has(name) && !ownerByName.has(name) && isListed(name)) {
      changes.removed.add(name)
    }
  }
  return changes
}

export const filterSkipped = (
  { asRead, added, removed }: SkippedGlyphs,
  isKept: (name: string) => boolean
): SkippedGlyphs => ({
  asRead,
  added: new Set([...added].filter(isKept)),
  removed: new Set([...removed].filter(isKept)),
})

const isSorted = (names: string[]) =>
  names.every((name, index) => index === 0 || names[index - 1]! <= name)

export const changeSkipped = (
  names: string[],
  { added, removed }: Pick<SkippedGlyphs, 'added' | 'removed'>
) => {
  const known = new Set(names)
  const kept = names.filter((name) => !removed.has(name))
  const missing = [...added].filter((name) => !known.has(name)).sort()
  const next = [...kept, ...missing]
  return missing.length > 0 && isSorted(kept) ? next.sort() : next
}

export const putSkippedGlyphs = (
  lib: Lib | null | undefined,
  skipped: SkippedGlyphs,
  // A file made here, which has no list yet.
  isNew = false
): Lib | null | undefined => {
  const listed = listSkipped(lib)
  const isChanged = skipped.added.size > 0 || skipped.removed.size > 0
  if (!isChanged && (listed || !isNew)) return lib
  const names = changeSkipped(listed ?? skipped.asRead, skipped)
  return listed || names.length > 0 ? { ...lib, [SKIP_EXPORT_KEY]: names } : lib
}

// A first list there would leave glyphs out that it still exports, and hide what
// is said in the UFOs from then on.
export const putSkippedInDesignspace = (
  ufo: UfoSourceData | undefined,
  skipped: SkippedGlyphs
) => {
  const lib = ufo?.designspace?.lib
  return ufo?.designspace &&
    listSkipped(lib) === undefined &&
    listSkippedInUfos(ufo).length > 0
    ? lib
    : putSkippedGlyphs(lib, skipped, !ufo?.designspace)
}

// Of the names that differ from HEAD, those a send may change there.
export const pickSkippedChanges = (input: {
  inHead: string[] | undefined
  here: string[] | undefined
  skipped: SkippedGlyphs
  touchedNames: string[]
  ownerByName: ReadonlyMap<string, string>
  isHeldBack: (glyphId: string) => boolean
  isNewFile: boolean
}) => {
  const { inHead, skipped, ownerByName } = input
  const before = inHead ?? skipped.asRead
  const wasSkipped = new Set(before)
  const isSkipped = new Set(input.here ?? skipped.asRead)
  const touched = new Set(input.touchedNames)
  for (const [name, owner] of ownerByName) {
    if (touched.has(owner)) touched.add(name)
  }
  const changes = { added: new Set<string>(), removed: new Set<string>() }
  const changedGlyphIds: string[] = []
  let hasHeldBack = false
  for (const name of touched) {
    if (isSkipped.has(name) === wasSkipped.has(name)) continue
    const glyphId = ownerByName.get(name) ?? name
    if (input.isHeldBack(glyphId)) {
      hasHeldBack = true
      continue
    }
    changes[isSkipped.has(name) ? 'added' : 'removed'].add(name)
    changedGlyphIds.push(glyphId)
  }
  const names = changeSkipped(before, changes)
  const isWritten =
    inHead ||
    ((input.isNewFile || changedGlyphIds.length > 0) && names.length > 0)
  return {
    names: isWritten ? names : undefined,
    changedGlyphIds,
    hasHeldBack,
  }
}
