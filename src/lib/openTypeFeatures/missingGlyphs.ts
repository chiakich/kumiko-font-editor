import { keepGdefGlyphs } from '@/lib/openTypeFeatures/gdefGlyphs'
import { createIncompleteRuleCheck } from '@/lib/openTypeFeatures/incompleteRules'
import { isValidGlyphName } from '@/lib/openTypeFeatures/validationNames'
import { getRuleGlyphReferences } from '@/lib/openTypeFeatures/ruleReferences'
import { splitGlyphList } from '@/lib/openTypeFeatures/rawFeatureTextUtils'
import type {
  AnchorPoint,
  GlyphSelector,
  OpenTypeFeaturesState,
  Rule,
} from '@/lib/openTypeFeatures/types'

// Ends the id of every diagnostic about a glyph the font does not have.
export const MISSING_GLYPH = 'missing-glyph'

type HasGlyph = (glyphId: string) => boolean

const isInFont = (name: string, hasGlyph: HasGlyph) => {
  if (hasGlyph(name)) return isValidGlyphName(name)
  const escaped = /^\\(?:(\d+)|(.+))$/.exec(name)
  return Boolean(
    escaped && hasGlyph(escaped[2] ?? `cid${escaped[1].padStart(5, '0')}`)
  )
}

// The names between the ends of a range such as a.sc-z.sc or cid1-cid9.
const expandRange = (start: string, end: string) => {
  if (start.length !== end.length || start === end) return null
  let from = 0
  while (start[from] === end[from]) from += 1
  let to = start.length
  while (start[to - 1] === end[to - 1]) to -= 1
  // Digits that both ends share still belong to the number.
  while (/\d/.test(start[from]) && /\d/.test(start[from - 1] ?? '')) from -= 1
  while (/\d/.test(start[to - 1]) && /\d/.test(start[to] ?? '')) to += 1
  const [first, last] = [start.slice(from, to), end.slice(from, to)]
  const isNumber = /^\d+$/.test(first) && /^\d+$/.test(last)
  if (!isNumber && !/^([a-z][a-z]|[A-Z][A-Z])$/.test(first + last)) return null
  const code = (text: string) => (isNumber ? Number(text) : text.charCodeAt(0))
  if (code(first) > code(last)) return null
  return Array.from({ length: code(last) - code(first) + 1 }, (_, index) => {
    const value = code(first) + index
    const middle = isNumber
      ? String(value).padStart(first.length, '0')
      : String.fromCharCode(value)
    return start.slice(0, from) + middle + start.slice(to)
  })
}

const listRange = (name: string) => {
  // CID numbers are written without the zeros that would pad them.
  const cids = /^\\(\d+)-\\(\d+)$/.exec(name)
  if (cids) {
    const [first, last] = [Number(cids[1]), Number(cids[2])]
    return first <= last && last <= 0xffff
      ? Array.from({ length: last - first + 1 }, (_, i) => `\\${first + i}`)
      : null
  }
  for (const { index } of name.matchAll(/-/g)) {
    const names = expandRange(name.slice(0, index), name.slice(index + 1))
    if (names) return names
  }
  return null
}

const splitMembers = (text: string) =>
  splitGlyphList(text.replace(/\s+-\s+/g, '-'))

// The names a class or rule uses can also be classes, lists and ranges.
export const listMissingGlyphs = (
  name: string,
  hasGlyph: HasGlyph
): string[] => {
  if (!name.trim() || name.startsWith('@') || isInFont(name, hasGlyph)) {
    return []
  }
  if (name.startsWith('[')) {
    return splitMembers(name.slice(1, -1)).flatMap((item) =>
      listMissingGlyphs(item, hasGlyph)
    )
  }
  return (listRange(name) ?? [name]).filter((item) => !isInFont(item, hasGlyph))
}

export const listMissingMembers = (glyphs: string[], hasGlyph: HasGlyph) =>
  listMissingGlyphs(`[${glyphs.join(' ')}]`, hasGlyph)

// NULL is only a word of the language in `sub a by NULL`.
const deletesGlyph = (rule: Rule) =>
  rule.kind === 'singleSubstitution' && rule.replacement === 'NULL'

export const listMissingRuleGlyphs = (rule: Rule, hasGlyph: HasGlyph) =>
  getRuleGlyphReferences(rule).flatMap((name) =>
    name === 'NULL' && deletesGlyph(rule)
      ? []
      : listMissingGlyphs(name, hasGlyph)
  )

const BLANK: GlyphSelector = { kind: 'glyph', glyph: '' }

const GLYPH_FIELDS = new Set([
  'glyph',
  'target',
  'left',
  'right',
  'replacement',
  'components',
  'alternates',
  'backtrack',
  'input',
  'lookahead',
  'selector',
  'baseGlyphs',
  'baseMarks',
  'ligatures',
  'glyphs',
])

const mapGlyphNames = <T>(value: T, map: (name: string) => string): T => {
  const visit = (item: unknown): unknown => {
    if (typeof item === 'string') return map(item)
    if (Array.isArray(item)) return item.map(visit)
    if (!item || typeof item !== 'object') return item
    return Object.fromEntries(
      Object.entries(item).map(([key, field]) => [
        key,
        GLYPH_FIELDS.has(key) ? visit(field) : field,
      ])
    )
  }
  return visit(value) as T
}

// What of the features a font can hold. A rule without one of its glyphs is
// left with a blank, which keeps it out of the generated text.
export const withoutMissingGlyphs = (
  state: OpenTypeFeaturesState,
  hasGlyph: HasGlyph
): OpenTypeFeaturesState => {
  const emptyClassNames = new Set<string>()
  const keepMembers = (text: string) =>
    splitMembers(text).flatMap((name) => {
      if (emptyClassNames.has(name)) return []
      return listMissingGlyphs(name, hasGlyph).length === 0
        ? [name]
        : (listRange(name) ?? []).filter((item) => isInFont(item, hasGlyph))
    })
  const isComplete = (text: string) =>
    listMissingGlyphs(text, hasGlyph).length === 0 &&
    !(text.match(/@[\w.-]+/g) ?? []).some((name) => emptyClassNames.has(name))
  const keepGlyphs = (glyphs: string[]) =>
    isComplete(`[${glyphs.join(' ')}]`) ? glyphs : keepMembers(glyphs.join(' '))
  const keepName = (name: string): string => {
    if (isComplete(name)) return name
    if (!name.startsWith('[')) return ''
    const kept = keepMembers(name.slice(1, -1))
    return kept.length > 0 ? `[${kept.join(' ')}]` : ''
  }

  let { glyphClasses } = state
  const markClasses = state.markClasses.map((markClass) => ({
    ...markClass,
    marks: markClass.marks
      .map((mark) => ({ ...mark, glyph: keepName(mark.glyph) }))
      .filter(({ glyph }) => glyph),
  }))
  const markClassIds = new Set(
    markClasses.filter(({ marks }) => marks.length > 0).map(({ id }) => id)
  )
  for (let size = -1; size !== emptyClassNames.size; ) {
    size = emptyClassNames.size
    glyphClasses = glyphClasses.map((item) => ({
      ...item,
      glyphs: keepGlyphs(item.glyphs),
    }))
    for (const { name, glyphs } of glyphClasses) {
      if (glyphs.length === 0) emptyClassNames.add(name)
    }
    for (const { id, name } of markClasses) {
      if (!markClassIds.has(id)) emptyClassNames.add(name)
    }
  }

  const keepAnchors = (anchors: Record<string, AnchorPoint>) => {
    const entries = Object.entries(anchors)
    const kept = entries.filter(([id]) => markClassIds.has(id))
    return entries.length > 0 && kept.length === 0
      ? null
      : Object.fromEntries(kept)
  }
  const keepRule = (rule: Rule): Rule => {
    const next = mapGlyphNames(rule, keepName)
    switch (next.kind) {
      case 'alternateSubstitution':
        return { ...next, alternates: next.alternates.filter(Boolean) }
      case 'markToBase': {
        const anchors = keepAnchors(next.anchors)
        return anchors ? { ...next, anchors } : { ...next, baseGlyphs: BLANK }
      }
      case 'markToMark': {
        const anchors = keepAnchors(next.anchors)
        return anchors ? { ...next, anchors } : { ...next, baseMarks: BLANK }
      }
      case 'markToLigature': {
        const kept = next.componentAnchors.map(keepAnchors)
        return kept.includes(null) &&
          kept.every((anchors) => !anchors || !Object.keys(anchors).length)
          ? { ...next, ligatures: BLANK }
          : { ...next, componentAnchors: kept.map((anchors) => anchors ?? {}) }
      }
      case 'singleSubstitution':
        return deletesGlyph(rule) ? { ...next, replacement: 'NULL' } : next
      default:
        return next
    }
  }

  const wasIncomplete = createIncompleteRuleCheck(state)
  const isWritten = new Set(
    state.lookups
      .filter(({ rules }) => !rules.every(wasIncomplete))
      .map(({ id }) => id)
  )
  let lookups = state.lookups.map((lookup) => ({
    ...lookup,
    rules: lookup.rules.map(keepRule),
  }))
  // A contextual rule still applies, without the lookups that have no rule left.
  for (let hasChanged = true; hasChanged; ) {
    const isIncomplete = createIncompleteRuleCheck({ glyphClasses })
    const lost = new Set(
      lookups
        .filter(
          ({ id, rules }) => isWritten.has(id) && rules.every(isIncomplete)
        )
        .map(({ id }) => id)
    )
    hasChanged = lost.size > 0
    lost.forEach((id) => isWritten.delete(id))
    if (hasChanged) {
      lookups = lookups.map((lookup) => ({
        ...lookup,
        rules: lookup.rules.map((rule) =>
          rule.kind === 'contextualSubstitution' ||
          rule.kind === 'contextualPositioning'
            ? {
                ...rule,
                input: rule.input.map((input) => ({
                  ...input,
                  lookupIds: input.lookupIds?.filter((id) => !lost.has(id)),
                })),
              }
            : rule
        ),
      }))
    }
  }

  return {
    ...state,
    glyphClasses,
    markClasses,
    lookups,
    gdef: keepGdefGlyphs(state.gdef, keepGlyphs),
  }
}
