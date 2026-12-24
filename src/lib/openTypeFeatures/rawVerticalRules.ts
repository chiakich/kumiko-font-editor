import { parseFeatureBlock } from '@/lib/openTypeFeatures/rawFeatureBlockParser'
import {
  splitCommaSeparatedContexts,
  splitGlyphPatternTokens,
} from '@/lib/openTypeFeatures/rawFeatureSelectorParser'
import {
  blankRange,
  collectFeatureBlocks,
  collectLookupBlocks,
  FEA_NAME_PATTERN,
  splitStatements,
  stripComments,
} from '@/lib/openTypeFeatures/rawFeatureTextUtils'
import type { Rule } from '@/lib/openTypeFeatures/types'

// Takes a glyph to the one that the font sets, null where only the font knows.
export type Substitute = (glyphId: string) => string | null

type Kind = 'simple' | 'multiple' | 'ligature' | 'alternate' | 'context'

interface Statement {
  kind: Kind
  // The glyphs that it can change; null where that is not known.
  touched: string[] | null
  // Only where nothing else decides.
  replacements?: Map<string, string>
}

const GLYPH_PATTERN = /^\\?[A-Za-z_.][A-Za-z0-9_.*+:^|~-]*$/

// "a-z" is a range, "one-han" is a name.
const isRange = (token: string) => {
  const [from, to, ...rest] = token.split('-')
  if (!from || !to || rest.length > 0 || from.length !== to.length) return false
  let start = 0
  while (start < from.length && from[start] === to[start]) start += 1
  let end = from.length
  while (end > start && from[end - 1] === to[end - 1]) end -= 1
  const parts = [from.slice(start, end), to.slice(start, end)]
  return (
    parts.every((part) => /^[a-z]$/.test(part)) ||
    parts.every((part) => /^[A-Z]$/.test(part)) ||
    parts.every((part) => /^\d{1,3}$/.test(part))
  )
}

const readClasses = (text: string) => {
  const definitions = new Map<string, string>()
  const ambiguous = new Set<string>()
  const rest = text.replace(
    /(?<![\w.'@-])@([\w.-]+)\s*=\s*([^;]*);/g,
    (match, name: string, body: string) => {
      const known = definitions.get(name)
      if (known !== undefined && known !== body) ambiguous.add(name)
      definitions.set(name, body)
      return ' '.repeat(match.length)
    }
  )
  const glyphsByName = new Map<string, string[] | null>()

  const expandAll = (body: string): string[] | null => {
    const glyphs: string[] = []
    for (const token of body.replace(/[[\]]/g, ' ').split(/\s+/)) {
      if (!token) continue
      const found = expand(token)
      if (!found) return null
      glyphs.push(...found)
    }
    return glyphs
  }
  const expand = (token: string): string[] | null => {
    if (token.startsWith('[')) return expandAll(token)
    if (!token.startsWith('@')) {
      return GLYPH_PATTERN.test(token) && !isRange(token)
        ? [token.replace('\\', '')]
        : null
    }
    const name = token.slice(1)
    const known = glyphsByName.get(name)
    if (known !== undefined) return known
    // Of a class that names itself, nothing is known.
    glyphsByName.set(name, null)
    const body = definitions.get(name)
    const glyphs =
      body === undefined || ambiguous.has(name) ? null : expandAll(body)
    glyphsByName.set(name, glyphs)
    return glyphs
  }
  return { rest, expand }
}

type Expand = ReturnType<typeof readClasses>['expand']

const joinAll = (lists: Array<string[] | null>) =>
  lists.every((list) => list !== null) ? lists.flat() : null

const readContext = (context: string, expand: Expand): string[] | null => {
  const tokens = splitGlyphPatternTokens(
    context.replace(new RegExp(`\\blookup\\s+${FEA_NAME_PATTERN}`, 'g'), ' ')
  )
  if (!tokens) return null
  const marked = tokens.filter((token) => token.endsWith("'"))
  return joinAll(
    (marked.length > 0 ? marked : tokens).map((token) =>
      expand(token.replace(/'$/, ''))
    )
  )
}

const readStatement = (statement: string, expand: Expand): Statement | null => {
  // Moves glyphs, or only tells of them.
  if (/^(pos|position|enum|enumerate|subtable|parameters)\b/.test(statement)) {
    return null
  }
  const ignored = statement.match(/^ignore\s+(sub|substitute)\s+([\s\S]+)$/)
  if (ignored) {
    const contexts = splitCommaSeparatedContexts(ignored[2])
    return {
      kind: 'context',
      touched: contexts
        ? joinAll(contexts.map((context) => readContext(context, expand)))
        : null,
    }
  }
  const rule = statement.match(
    /^(sub|substitute|rsub|reversesub)\s+([\s\S]+?)(?:\s+(by|from)\s+([\s\S]+))?$/
  )
  if (!rule) {
    return /^ignore\s+pos/.test(statement)
      ? null
      : { kind: 'context', touched: null }
  }
  const [, keyword, pattern, by, result] = rule
  const touched = readContext(pattern, expand)
  if (pattern.includes("'") || !by || keyword.startsWith('r')) {
    return { kind: 'context', touched }
  }
  if (by === 'from') return { kind: 'alternate', touched }
  const targets = splitGlyphPatternTokens(pattern)
  const results = splitGlyphPatternTokens(result)
  if (targets && targets.length > 1) return { kind: 'ligature', touched }
  if (results?.length !== 1 || results[0] === 'NULL') {
    return { kind: 'multiple', touched }
  }
  const forms = expand(results[0])
  if (!touched || !forms) return { kind: 'simple', touched }
  return forms.length === 1 || forms.length === touched.length
    ? {
        kind: 'simple',
        touched,
        replacements: new Map(
          touched.map((glyph, index) => [
            glyph,
            forms.length === 1 ? forms[0] : forms[index],
          ])
        ),
      }
    : { kind: 'simple', touched }
}

const toSubstitute = (
  statements: Statement[],
  hasFlag: boolean
): Substitute => {
  const isUnknown = statements.some(({ touched }) => !touched)
  const undecided = new Set(
    statements.flatMap(({ touched, replacements }) =>
      replacements && !hasFlag ? [] : (touched ?? [])
    )
  )
  const forms = new Map<string, string>()
  for (const { replacements = [] } of statements) {
    for (const [from, to] of replacements) {
      if (!forms.has(from)) forms.set(from, to)
    }
  }
  return (glyphId) =>
    isUnknown || undecided.has(glyphId) ? null : (forms.get(glyphId) ?? glyphId)
}

const readLookup = (body: string, expand: Expand, isNamed: boolean) => {
  const statements: Statement[] = []
  let hasFlag = false
  for (const text of splitStatements(body)) {
    const flag = text.match(/^lookupflag\s+(.+)$/)?.[1]
    if (flag !== undefined) {
      hasFlag = flag.trim() !== '0'
      continue
    }
    const statement = readStatement(text, expand)
    if (statement) statements.push(statement)
  }
  if (isNamed) return toSubstitute(statements, hasFlag)

  // Outside of a lookup, a change of kind starts another one. feaLib joins
  // some kinds, and then a glyph is only changed once.
  const canJoin = statements.some(
    ({ kind }) => kind === 'multiple' || kind === 'ligature'
  )
  const groups: Statement[][] = []
  for (const statement of statements) {
    const group = groups.at(-1)
    if (group?.[0].kind === statement.kind) group.push(statement)
    else groups.push([statement])
  }
  const steps = groups.map((group) => toSubstitute(group, hasFlag))
  return (glyphId: string) =>
    steps.reduce<string | null>((current, step) => {
      const next = current === null ? null : step(current)
      const isUnsure = canJoin && current !== glyphId && next !== current
      return isUnsure ? null : next
    }, glyphId)
}

const SINGLE_RULE = {
  id: 'draft',
  kind: 'singleSubstitution',
  target: { kind: 'glyph', glyph: '' },
  replacement: '',
  meta: { origin: 'manual' },
} satisfies Rule

const DEFAULT_SYSTEM = { script: 'DFLT', language: 'dflt' }

// Reads the vert feature alone, as other parts of the text may use anything.
export const readVerticalRules = (rawText: string, tag: string): Substitute => {
  const { rest, expand } = readClasses(stripComments(rawText))
  const lookups = new Map<string, { place: number[]; read: Substitute }>()
  const idByName = new Map<string, string>()
  let count = 0
  const addLookup = (place: number[], read: Substitute, name?: string) => {
    count += 1
    const id = String(count)
    lookups.set(id, { place: [...place, count], read })
    if (name) idByName.set(name, id)
    return id
  }

  const blocks = collectFeatureBlocks(rest).filter(({ name }) => name === tag)
  const outside = blocks.reduce(
    (text, { start, end }) => blankRange(text, start, end),
    rest
  )
  for (const { name, body, start } of collectLookupBlocks(outside)) {
    addLookup([start], readLookup(body, expand, true), name)
  }

  const systems = [
    ...rest.matchAll(/\blanguagesystem\s+(\w{2,4})\s+(\w{2,4})\s*;/g),
  ].map(([, script, language]) => ({ script, language }))
  const idsByLanguage = new Map<string, Set<string>>()
  let isUnknown = blocks.length === 0
  for (const { body, start } of blocks) {
    const entries: Parameters<typeof parseFeatureBlock>[1]['entries'] =
      new Map()
    // The block parser only sorts out languages here.
    const bodies = new WeakMap<Rule[], string>()
    const unread = parseFeatureBlock(body, {
      entries,
      defaultSystems: systems.length > 0 ? systems : [DEFAULT_SYSTEM],
      findLookupId: (name) => idByName.get(name),
      reportMisread: () => {},
      parse: (text) => {
        const rules: Rule[] = [SINGLE_RULE]
        bodies.set(rules, text)
        return { rules, lookupFlag: {}, unsupportedStatements: [] }
      },
      commit: ({ rules, name }) =>
        addLookup(
          [start],
          readLookup(bodies.get(rules)!, expand, name !== undefined),
          name
        ),
    })
    if (unread.length > 0) isUnknown = true
    for (const [key, { lookupIds }] of entries) {
      const ids = idsByLanguage.get(key) ?? new Set()
      lookupIds.forEach((id) => ids.add(id))
      if (ids.size > 0) idsByLanguage.set(key, ids)
    }
  }
  if (isUnknown) return () => null

  // Lookups apply in the order of the text.
  const lists = [...idsByLanguage.values()].map((ids) =>
    [...ids]
      .map((id) => lookups.get(id)!)
      .sort(
        (left, right) =>
          left.place[0] - right.place[0] || left.place[1] - right.place[1]
      )
  )
  // The language of the text is not known, so all have to agree.
  return (glyphId) => {
    const results = lists.map((list) =>
      list.reduce<string | null>(
        (current, { read }) => (current === null ? null : read(current)),
        glyphId
      )
    )
    const [first = glyphId, ...others] = results
    return others.every((result) => result === first) ? first : null
  }
}
