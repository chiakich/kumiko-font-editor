import type { LanguageSystemTags } from '@/lib/openTypeFeatures/languageSystems'
import {
  getLookupShape,
  type ParsedLookupStatements,
} from '@/lib/openTypeFeatures/rawFeatureLookupParser'
import {
  collectLookupBlocks,
  splitStatements,
} from '@/lib/openTypeFeatures/rawFeatureTextUtils'

type LookupShape = NonNullable<ReturnType<typeof getLookupShape>>

export interface FeatureBlockLookup extends ParsedLookupStatements {
  shape: LookupShape
  // Absent for rules written straight into the feature.
  name?: string
}

interface FeatureBlockContext {
  defaultSystems: readonly LanguageSystemTags[]
  // Registrations of one tag, shared by every block written for it.
  entries: Map<string, LanguageSystemTags & { lookupIds: string[] }>
  parse: (body: string) => ParsedLookupStatements
  commit: (lookup: FeatureBlockLookup) => string
  findLookupId: (name: string) => string | undefined
  reportMisread: (statement: string) => void
}

type BlockItem =
  | { kind: 'lookup'; name: string; body: string; raw: string }
  | { kind: 'statement'; text: string }

const splitBlockItems = (body: string): BlockItem[] => {
  const items: BlockItem[] = []
  const pushStatements = (text: string) =>
    items.push(
      ...splitStatements(text).map((statement) => ({
        kind: 'statement' as const,
        text: statement,
      }))
    )
  let cursor = 0
  for (const block of collectLookupBlocks(body)) {
    pushStatements(body.slice(cursor, block.start))
    items.push({
      kind: 'lookup',
      name: block.name,
      body: block.body,
      raw: block.raw.trim(),
    })
    cursor = block.end
  }
  pushStatements(body.slice(cursor))
  return items
}

const isLookupFlag = (statement: string) => /^lookupflag\s/i.test(statement)

// Follows feaLib: rules before any script statement belong to every declared
// language system, and a language starts with the rules of its script.
export const parseFeatureBlock = (
  body: string,
  {
    commit,
    defaultSystems,
    entries,
    findLookupId,
    parse,
    reportMisread,
  }: FeatureBlockContext
): string[] => {
  const unsupported: string[] = []
  let systems = defaultSystems
  let script = 'DFLT'
  let lookupFlag: string | null = null
  let loose: string[] = []
  const looseKinds = new Set<string>()

  const keyOf = (system: LanguageSystemTags) =>
    `${system.script}/${system.language}`
  const register = (lookupId: string) => {
    for (const system of systems) {
      const key = keyOf(system)
      const lookupIds = entries.get(key)?.lookupIds ?? []
      if (!lookupIds.includes(lookupId)) {
        entries.set(key, { ...system, lookupIds: [...lookupIds, lookupId] })
      }
    }
  }
  const setLanguage = (language: string, includeDefault: boolean) => {
    const system = { script, language }
    const inherited =
      entries.get(keyOf({ script, language: 'dflt' }))?.lookupIds ?? []
    const own = entries.get(keyOf(system))?.lookupIds ?? []
    entries.set(keyOf(system), {
      ...system,
      lookupIds: includeDefault
        ? [...new Set([...inherited, ...own])]
        : own.filter((id) => !inherited.includes(id)),
    })
    systems = [system]
  }
  const withFlag = (statements: string[]) =>
    [...(lookupFlag ? [lookupFlag] : []), ...statements].join(';\n')

  const commitLoose = (statements: string[]) => {
    const parsed = parse(withFlag(statements))
    unsupported.push(...parsed.unsupportedStatements)
    parsed.rules.forEach(({ kind }) => looseKinds.add(kind))
    const shape = getLookupShape(parsed.rules)
    if (shape) {
      register(commit({ ...parsed, shape }))
      return
    }
    // One lookup holds one kind of rule, so a change of kind starts another.
    const groups: Array<{ type: string | null; statements: string[] }> = []
    for (const statement of parsed.rules.length > 0 ? statements : []) {
      const group = groups.at(-1)
      const type =
        getLookupShape(parse(statement).rules)?.lookupType ??
        group?.type ??
        null
      if (group?.type === type) {
        group.statements.push(statement)
      } else {
        groups.push({ type, statements: [statement] })
      }
    }
    for (const { statements: group } of groups) {
      const part = parse(withFlag(group))
      const partShape = getLookupShape(part.rules)
      if (partShape) {
        register(commit({ ...part, shape: partShape }))
      } else {
        unsupported.push(...group)
      }
    }
  }
  const flush = () => {
    if (loose.length > 0) commitLoose(loose)
    loose = []
  }

  for (const item of splitBlockItems(body)) {
    if (item.kind === 'lookup') {
      flush()
      const flags = splitStatements(item.body).filter(isLookupFlag)
      const parsed = parse(flags.length > 0 ? item.body : withFlag([item.body]))
      lookupFlag = flags.at(-1) ?? lookupFlag
      const shape = getLookupShape(parsed.rules)
      if (parsed.unsupportedStatements.length > 0 || !shape) {
        unsupported.push(item.raw)
      } else {
        register(commit({ ...parsed, shape, name: item.name }))
      }
      continue
    }

    const statement = item.text
    const scriptTag = statement.match(/^script\s+([A-Za-z0-9]{2,4})$/)?.[1]
    if (scriptTag) {
      flush()
      const [current] = systems
      script = scriptTag
      if (
        systems.length !== 1 ||
        current.script !== scriptTag ||
        current.language !== 'dflt'
      ) {
        lookupFlag = null
        setLanguage('dflt', true)
      }
      continue
    }
    const language = statement.match(
      /^language\s+([A-Za-z0-9]{2,4})(?:\s+(include|exclude)_dflt)?$/
    )
    if (language) {
      flush()
      setLanguage(language[1], language[2] !== 'exclude')
      continue
    }
    const reference = statement.match(/^lookup\s+(\S+)$/)?.[1]
    if (reference) {
      flush()
      const lookupId = findLookupId(reference)
      if (lookupId) {
        register(lookupId)
      } else {
        unsupported.push(statement)
      }
      continue
    }
    if (isLookupFlag(statement)) {
      flush()
      lookupFlag = statement
      continue
    }
    loose.push(statement)
  }
  flush()
  // One glyph for one is part of the one-to-many lookup of its block, where it
  // does not feed the other rules.
  if (
    looseKinds.has('singleSubstitution') &&
    looseKinds.has('multipleSubstitution')
  ) {
    reportMisread(body.trim())
  }
  return unsupported
}
