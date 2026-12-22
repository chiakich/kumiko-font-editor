import type {
  GlyphSelector,
  OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures/types'
import { isValidGlyphName } from '@/lib/openTypeFeatures/validationNames'
import { createKerningClasses } from '@/lib/kerning/kerningClasses'
import type { KerningGroup, KerningPair } from '@/domain'

const sanitizeClassName = (name: string) => {
  const cleaned = name.replace(/^@/, '').replace(/[^A-Za-z0-9._]/g, '_')
  return /^[A-Za-z_]/.test(cleaned) ? cleaned : `kumiko_${cleaned}`
}

export interface SynthesizeKerningInput {
  kerningGroups?: readonly KerningGroup[]
  kerningPairs?: readonly KerningPair[]
  // Vertical (vkrn) pairs: values adjust the y-advance in vertical text.
  verticalKerningPairs?: readonly KerningPair[]
  // Glyphs actually present in the export; pairs and members outside are
  // dropped so feaLib never sees a name the font lacks.
  availableGlyphIds: ReadonlySet<string>
  // Pairs the IR's own kern feature already carries are skipped: both lookups
  // would apply and the kerning would double.
  state?: OpenTypeFeaturesState
}

export interface SyntheticKerningFea {
  text: string
  pairCount: number
  skippedPairCount: number
}

const selectorKey = (
  selector: GlyphSelector,
  classNameByRef: ReadonlyMap<string, string>
) =>
  selector.kind === 'glyph'
    ? `g:${selector.glyph}`
    : `c:${classNameByRef.get(selector.classId) ?? selector.classId.replace(/^@/, '')}`

// Pair keys the IR's own kerning features already position (accepted
// suggestions or imported GPOS recreated as IR), grouped by feature tag. One
// pass over the state serves both orientations.
const collectIrKernPairKeys = (state: OpenTypeFeaturesState | undefined) => {
  const keysByTag = new Map<string, Set<string>>([
    ['kern', new Set<string>()],
    ['vkrn', new Set<string>()],
  ])
  if (!state) {
    return keysByTag
  }
  const classNameById = new Map(
    state.glyphClasses.map((glyphClass) => [
      glyphClass.id,
      glyphClass.name.replace(/^@/, ''),
    ])
  )
  const lookupById = new Map(state.lookups.map((lookup) => [lookup.id, lookup]))
  for (const feature of state.features) {
    const keys = keysByTag.get(feature.tag)
    if (!keys || !feature.isActive) {
      continue
    }
    for (const lookupId of feature.entries.flatMap(
      (entry) => entry.lookupIds
    )) {
      for (const rule of lookupById.get(lookupId)?.rules ?? []) {
        if (rule.kind !== 'pairPositioning') {
          continue
        }
        const left =
          rule.left.kind === 'glyph'
            ? `g:${rule.left.glyph}`
            : `c:${classNameById.get(rule.left.classId) ?? rule.left.classId.replace(/^@/, '')}`
        const right =
          rule.right.kind === 'glyph'
            ? `g:${rule.right.glyph}`
            : `c:${classNameById.get(rule.right.classId) ?? rule.right.classId.replace(/^@/, '')}`
        keys.add(`${left}|${right}`)
      }
    }
  }
  return keysByTag
}

// Projects the project's kerning data (UFO kerning.plist model: groups +
// pairs) into a FEA kern feature, so kerning reaches every compiled binary —
// exports and the shaping preview alike — without a manual conversion step.
export const synthesizeKerningFea = (
  input: SynthesizeKerningInput
): SyntheticKerningFea | null => {
  const groups = input.kerningGroups ?? []
  const pairs = input.kerningPairs ?? []
  const verticalPairs = input.verticalKerningPairs ?? []
  if (pairs.length === 0 && verticalPairs.length === 0) {
    return null
  }

  const isAvailable = (glyphId: string) =>
    input.availableGlyphIds.has(glyphId) && isValidGlyphName(glyphId)

  // Group references arrive as ids or names; both map to one FEA class name.
  const classNameByRef = new Map<string, string>()
  const groupByRef = new Map<string, KerningGroup>()
  const usedNames = new Set<string>()
  for (const group of groups) {
    let className = sanitizeClassName(group.name)
    while (usedNames.has(className)) {
      className = `${className}_`
    }
    usedNames.add(className)
    const members = { ...group, glyphs: group.glyphs.filter(isAvailable) }
    for (const reference of [group.id, group.name, `@${group.name}`]) {
      if (groupByRef.has(reference)) continue
      classNameByRef.set(reference, className)
      groupByRef.set(reference, members)
    }
  }

  const classLines: string[] = []
  const classNameByMembers = new Map<string, string>()
  const usedClassNames = new Set<string>()
  const nameClass = (name: string, glyphs: string[]) => {
    const members = glyphs.join(' ')
    const known = classNameByMembers.get(members)
    if (known) return known
    const base = sanitizeClassName(name)
    let className = base
    for (let copy = 1; usedClassNames.has(className); copy += 1) {
      className = `${base}_${copy}`
    }
    usedClassNames.add(className)
    classNameByMembers.set(members, className)
    classLines.push(`@${className} = [${members}];`)
    return className
  }

  let pairCount = 0
  let skippedPairCount = 0

  const irPairKeysByTag = collectIrKernPairKeys(input.state)
  const buildRules = (
    pairList: readonly KerningPair[],
    tag: 'kern' | 'vkrn'
  ): string[] => {
    const irPairKeys = irPairKeysByTag.get(tag) ?? new Set<string>()
    const isUsable = (selector: GlyphSelector) =>
      selector.kind === 'glyph'
        ? isAvailable(selector.glyph)
        : (groupByRef.get(selector.classId)?.glyphs.length ?? 0) > 0
    const usable = pairList.filter(
      (pair) =>
        Number.isFinite(pair.value) &&
        !irPairKeys.has(
          `${selectorKey(pair.left, classNameByRef)}|${selectorKey(pair.right, classNameByRef)}`
        ) &&
        isUsable(pair.left) &&
        isUsable(pair.right)
    )
    pairCount += usable.length
    skippedPairCount += pairList.length - usable.length

    // vkrn adjusts the y-advance: spell out the value record so the
    // semantics never depend on feaLib's single-value special-casing.
    const formatValue = (value: number) =>
      tag === 'vkrn' ? `<0 0 0 ${Math.round(value)}>` : Math.round(value)
    const { glyphRules, classRules } = createKerningClasses(usable, groupByRef)
    return [
      ...glyphRules.map(
        ({ left, right, value }) =>
          `    pos ${left} ${right} ${formatValue(value)};`
      ),
      ...classRules.map(
        ({ left, right, value }) =>
          `    pos @${nameClass(left.name, left.glyphs)} @${nameClass(right.name, right.glyphs)} ${formatValue(value)};`
      ),
    ]
  }

  const rules = buildRules(pairs, 'kern')
  const verticalRules = buildRules(verticalPairs, 'vkrn')

  if (rules.length === 0 && verticalRules.length === 0) {
    return null
  }

  const text = [
    '# Kumiko: kerning features synthesized from project kerning data.',
    ...classLines,
    ...(rules.length > 0 ? ['feature kern {', ...rules, '} kern;'] : []),
    ...(verticalRules.length > 0
      ? ['feature vkrn {', ...verticalRules, '} vkrn;']
      : []),
    '',
  ].join('\n')

  return { text, pairCount, skippedPairCount }
}
