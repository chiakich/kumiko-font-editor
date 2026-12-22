import {
  parseDesignspace,
  type DesignspaceRule,
} from '@/lib/fontFormats/designspace'
import type { KumikoProjectRecord } from '@/lib/project/kumikoProjectTypes'

// The glyphs that rules put in the place of others. They hold bracket layers of
// the glyph they replace and are no glyphs of the project.
export const findSubstitutes = (
  rules: DesignspaceRule[],
  isGlyph: (name: string) => boolean
) => {
  const replacedBy = new Map<string, Set<string>>()
  for (const { substitutions } of rules) {
    for (const { name, with: target } of substitutions) {
      replacedBy.set(target, (replacedBy.get(target) ?? new Set()).add(name))
    }
  }
  const isSubstitute = (name: string) => replacedBy.has(name) && !isGlyph(name)
  // A substitute can be replaced again.
  const ownersOf = (name: string, seen = new Set<string>()): string[] => {
    if (!isSubstitute(name)) return [name]
    if (seen.has(name)) return []
    seen.add(name)
    return [
      ...new Set(
        [...replacedBy.get(name)!].flatMap((from) => ownersOf(from, seen))
      ),
    ]
  }
  return {
    names: [...replacedBy.keys()].filter(isSubstitute),
    isSubstitute,
    ownersOf: (name: string) => ownersOf(name),
    ownerOf: (name: string) =>
      isSubstitute(name)
        ? (ownersOf(name).find(isGlyph) ?? ownersOf(name)[0])
        : undefined,
  }
}

// Those of the project and of another version of its designspace.
export const findProjectSubstitutes = (
  project: KumikoProjectRecord | undefined,
  // Those with a record: a glyph order can list substitutes as well.
  glyphIds: ReadonlySet<string>,
  otherDesignspace: string | null
) =>
  findSubstitutes(
    [
      ...(project?.sourceData?.ufo?.designspace?.rules ?? []),
      ...((otherDesignspace && parseDesignspace(otherDesignspace).rules) || []),
    ],
    (name) => glyphIds.has(name)
  )
