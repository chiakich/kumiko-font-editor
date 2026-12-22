import {
  RAW_FEATURE_DIAGNOSTIC_PREFIX,
  RAW_FEATURE_TEXT_SOURCE_ID,
  removeRawFeatureTextClassification,
} from '@/lib/openTypeFeatures/featureSourceSections'
import {
  mergeRawRecords,
  type RawRecords,
} from '@/lib/openTypeFeatures/mergeRawRecords'
import { parseFeatureBlock } from '@/lib/openTypeFeatures/rawFeatureBlockParser'
import { toStableIdPart } from '@/lib/openTypeFeatures/ids'
import {
  getLookupShape,
  parseLookupStatements,
  partitionLookupCandidates,
  type LookupDependencyCandidate,
} from '@/lib/openTypeFeatures/rawFeatureLookupParser'
import { extractFeatureParamsFromBody } from '@/lib/openTypeFeatures/rawFeatureParamsParser'
import { getRawFeatureText } from '@/lib/openTypeFeatures/rawFeatureSnippets'
import type { InlineGlyphClassRegistrar } from '@/lib/openTypeFeatures/rawFeatureSelectorParser'
import {
  glyphsForGdefClassToken,
  parseGdefBlock,
} from '@/lib/openTypeFeatures/rawFeatureGdefParser'
import {
  blankRange,
  collectFeatureBlocks,
  collectLookupBlocks,
  isInsideRange,
  makeGlyphClassId,
  makeLanguageSystemId,
  makeMarkClassId,
  splitGlyphList,
  splitStatements,
  stripComments,
  type FeaBlockMatch,
} from '@/lib/openTypeFeatures/rawFeatureTextUtils'
import type {
  FeatureDiagnostic,
  FeatureOrigin,
  FeatureParams,
  FeatureRecord,
  GdefState,
  GlyphClass,
  LanguageSystem,
  LookupOrigin,
  LookupRecord,
  MarkClass,
  OpenTypeFeaturesState,
  Rule,
  ValueRecord,
} from '@/lib/openTypeFeatures/types'

type RawFeatureTextOrigin = 'manual-input' | 'ufo-import'

interface ClassifyRawFeatureTextOptions {
  origin?: RawFeatureTextOrigin
  // Reads text as this earlier version did, though it means something else.
  asVersion?: number
}

interface ParsedRawFeatureText extends RawRecords {
  gdef: GdefState | null
  unsupportedStatements: string[]
  // Statements that would become rules with another effect.
  misreadStatements: string[]
}

// Records the text may refer to without defining them.
type KnownRecords = Pick<
  OpenTypeFeaturesState,
  'glyphClasses' | 'markClasses' | 'lookups'
>

interface LookupCandidate extends LookupDependencyCandidate {
  record: LookupRecord
  raw: string
}

const getFeatureOrigin = (origin: RawFeatureTextOrigin): FeatureOrigin =>
  origin === 'ufo-import' ? 'imported' : 'manual'

const getLookupOrigin = (origin: RawFeatureTextOrigin): LookupOrigin =>
  origin === 'ufo-import' ? 'imported' : 'manual'

// Raised when the same text gives different rules than before.
export const RAW_CLASSIFIER_VERSION = 4

const DRAFT_LOOKUP_ID = 'draft'
const INLINE_CLASS_PREFIX = '@KumikoRawInline_'

// In these, a number alone is an advance downwards.
const VERTICAL_FEATURES = new Set(['vkrn', 'vpal', 'vhal', 'valt'])

const toVerticalValue = <Value extends ValueRecord | undefined>(
  value: Value
) =>
  value && Object.keys(value).join() === 'xAdvance'
    ? { yAdvance: value.xAdvance }
    : value

const toVerticalRule = (rule: Rule): Rule => {
  switch (rule.kind) {
    case 'singlePositioning':
      return { ...rule, value: toVerticalValue(rule.value) }
    case 'pairPositioning':
      return {
        ...rule,
        firstValue: toVerticalValue(rule.firstValue),
        ...(rule.secondValue && {
          secondValue: toVerticalValue(rule.secondValue),
        }),
      }
    default:
      return rule
  }
}

const toClassName = (name: string) => (name.startsWith('@') ? name : `@${name}`)

type FeatureBlockEntries = Parameters<typeof parseFeatureBlock>[1]['entries']

const makeLanguageSystem = (
  script: string,
  language: string
): LanguageSystem => ({
  id: makeLanguageSystemId(script, language),
  script,
  language,
})

const makeUnique = (base: string, used: Set<string>) => {
  let value = base
  for (let suffix = 2; used.has(value); suffix += 1) value = `${base}_${suffix}`
  used.add(value)
  return value
}

const makeRawDiagnostic = (
  unsupportedStatements: string[]
): FeatureDiagnostic => ({
  id: `${RAW_FEATURE_DIAGNOSTIC_PREFIX}-unsupported-statements`,
  severity: 'warning',
  message: `Raw .fea source contains ${unsupportedStatements.length} statement${
    unsupportedStatements.length === 1 ? '' : 's'
  } that Kumiko cannot classify yet. The raw source is preserved for export.`,
  target: { kind: 'global' },
})

const collectGdefBlocks = (text: string) =>
  [...text.matchAll(/\btable\s+GDEF\s*\{([\s\S]*?)\}\s*GDEF\s*;/g)].map(
    (match): FeaBlockMatch => ({
      body: match[1],
      end: (match.index ?? 0) + match[0].length,
      name: 'GDEF',
      raw: match[0],
      start: match.index ?? 0,
    })
  )

const toLookupRecord = (
  lookup: Omit<LookupRecord, 'editable' | 'origin' | 'meta'>,
  origin: LookupOrigin
): LookupRecord => ({
  id: lookup.id,
  markAttachmentClassId: lookup.markAttachmentClassId,
  markFilteringSetClassId: lookup.markFilteringSetClassId,
  name: lookup.name,
  table: lookup.table,
  lookupType: lookup.lookupType,
  lookupFlag: lookup.lookupFlag,
  rules: lookup.rules,
  editable: true,
  origin,
  meta: {
    sourceSectionId: RAW_FEATURE_TEXT_SOURCE_ID,
    classifiedFromRawFeatureText: true,
  },
})

// Ids leave out signs and the end of a long name, so names can share one.
const claimId = (
  id: string,
  name: string,
  taken: ReadonlyMap<string, { name: string }>
) => {
  const isTaken = (candidate: string) => {
    const owner = taken.get(candidate)
    return owner !== undefined && toClassName(owner.name) !== name
  }
  let claimed = id
  for (let suffix = 2; isTaken(claimed); suffix += 1) {
    claimed = `${id}_${suffix}`
  }
  return claimed
}

const parseRawFeatureText = (
  rawFeatureText: string,
  sourceOrigin: RawFeatureTextOrigin,
  projectSystems: readonly LanguageSystem[],
  known: KnownRecords,
  version = RAW_CLASSIFIER_VERSION
): ParsedRawFeatureText => {
  const featureOrigin = getFeatureOrigin(sourceOrigin)
  const lookupOrigin = getLookupOrigin(sourceOrigin)
  const glyphClasses: GlyphClass[] = []
  const glyphClassById = new Map(
    known.glyphClasses.map((item) => [item.id, item])
  )
  const markClassById = new Map<string, MarkClass>()
  let gdef: GdefState | null = null
  const lookups: LookupRecord[] = []
  const features: FeatureRecord[] = []
  const languageSystems = new Map<string, LanguageSystem>()
  const unsupportedStatements: string[] = []
  const misreadStatements: string[] = []
  const glyphClassIdByName = new Map(
    known.glyphClasses.map((item) => [toClassName(item.name), item.id])
  )
  const glyphClassGlyphsByName = new Map(
    known.glyphClasses.map((item) => [toClassName(item.name), item.glyphs])
  )
  const markClassIdByName = new Map(
    known.markClasses.map((item) => [toClassName(item.name), item.id])
  )
  const positionByLookupId = new Map<string, number>()
  const inlineGlyphClassIdByKey = new Map(
    known.glyphClasses
      .filter(({ name }) => name.startsWith(INLINE_CLASS_PREFIX))
      .map(({ id, glyphs }) => [glyphs.join(' '), id])
  )
  const nextSuffixByInlineId = new Map<string, number>()
  let workingText = stripComments(rawFeatureText)

  const registerInlineGlyphClass: InlineGlyphClassRegistrar = (glyphs) => {
    if (glyphs.length === 0) return null

    const key = glyphs.join(' ')
    const existingClassId = inlineGlyphClassIdByKey.get(key)
    if (existingClassId) return existingClassId

    const baseName = `${INLINE_CLASS_PREFIX}${toStableIdPart(key)}`
    // An id leaves out the end of a long name.
    const baseId = makeGlyphClassId(baseName)
    let name = baseName
    let classId = baseId
    let suffix = nextSuffixByInlineId.get(baseId) ?? 2
    while (glyphClassById.has(classId) || glyphClassIdByName.has(name)) {
      name = `${baseName}_${suffix}`
      classId = `${baseId}_${suffix}`
      suffix += 1
    }
    nextSuffixByInlineId.set(baseId, suffix)

    const glyphClass: GlyphClass = {
      id: classId,
      name,
      glyphs,
      origin: featureOrigin,
      meta: {
        sourceSectionId: RAW_FEATURE_TEXT_SOURCE_ID,
        classifiedFromRawFeatureText: true,
      },
    }
    glyphClasses.push(glyphClass)
    glyphClassById.set(classId, glyphClass)
    glyphClassIdByName.set(name, classId)
    glyphClassGlyphsByName.set(name, glyphs)
    inlineGlyphClassIdByKey.set(key, classId)
    return classId
  }

  for (const match of workingText.matchAll(
    /@([A-Za-z0-9_.-]+)\s*=\s*\[([^\]]*)\]\s*;/g
  )) {
    const className = `@${match[1]}`
    const glyphs = splitGlyphList(match[2])
    const plainId = makeGlyphClassId(className)
    const classId =
      version >= 4 ? claimId(plainId, className, glyphClassById) : plainId
    // A feature may give a name its own meaning, which one class cannot hold.
    if (
      glyphClasses.some(
        ({ name, glyphs: other }) =>
          name === className && other.join(' ') !== glyphs.join(' ')
      )
    ) {
      misreadStatements.push(match[0])
    }
    glyphClassIdByName.set(className, classId)
    const glyphClass: GlyphClass = {
      id: classId,
      name: className,
      glyphs,
      origin: featureOrigin,
      meta: {
        sourceSectionId: RAW_FEATURE_TEXT_SOURCE_ID,
        classifiedFromRawFeatureText: true,
      },
    }
    glyphClasses.push(glyphClass)
    glyphClassById.set(classId, glyphClass)
    glyphClassGlyphsByName.set(className, glyphs)
    const key = glyphs.join(' ')
    if (
      className.startsWith(INLINE_CLASS_PREFIX) &&
      !inlineGlyphClassIdByKey.has(key)
    ) {
      inlineGlyphClassIdByKey.set(key, classId)
    }
    workingText = blankRange(
      workingText,
      match.index ?? 0,
      (match.index ?? 0) + match[0].length
    )
  }

  for (const block of collectGdefBlocks(workingText)) {
    const parsed = parseGdefBlock(
      block.body,
      featureOrigin,
      glyphClassIdByName,
      glyphClassById
    )
    if (parsed.unsupportedStatements.length > 0 || !parsed.gdef) {
      unsupportedStatements.push(block.raw.trim())
    } else {
      gdef = parsed.gdef
    }
    workingText = blankRange(workingText, block.start, block.end)
  }

  for (const match of workingText.matchAll(
    /\bmarkClass\s+(.+?)\s+<\s*anchor\s+(-?\d+)\s+(-?\d+)\s*>\s+(@[A-Za-z_][A-Za-z0-9_.-]*)\s*;/g
  )) {
    const glyphs = glyphsForGdefClassToken(
      match[1],
      glyphClassIdByName,
      glyphClassById
    )
    if (!glyphs || glyphs.length === 0) continue

    const className = match[4]
    const plainId = makeMarkClassId(className)
    const classId =
      version >= 4 ? claimId(plainId, className, markClassById) : plainId
    markClassIdByName.set(className, classId)
    const existing = markClassById.get(classId)
    const markClass: MarkClass = existing ?? {
      id: classId,
      name: className,
      marks: [],
    }
    for (const glyph of glyphs) {
      markClass.marks.push({
        glyph,
        anchor: {
          x: Number(match[2]),
          y: Number(match[3]),
        },
      })
    }
    markClassById.set(classId, markClass)
    workingText = blankRange(
      workingText,
      match.index ?? 0,
      (match.index ?? 0) + match[0].length
    )
  }

  for (const match of workingText.matchAll(
    /\blanguagesystem\s+([A-Za-z0-9]{2,4})\s+([A-Za-z0-9]{2,4})\s*;/g
  )) {
    const languageSystem = makeLanguageSystem(match[1], match[2])
    languageSystems.set(languageSystem.id, languageSystem)
    workingText = blankRange(
      workingText,
      match.index ?? 0,
      (match.index ?? 0) + match[0].length
    )
  }

  const featureBlocks = collectFeatureBlocks(workingText)
  const featureRanges = featureBlocks.map((block) => ({
    start: block.start,
    end: block.end,
  }))
  const lookupBlocks = collectLookupBlocks(workingText).filter(
    (block) => !isInsideRange(block.start, featureRanges)
  )
  const usedLookupIds = new Set<string>()
  const lookupIdByName = new Map(
    known.lookups.map((lookup) => [lookup.name, lookup.id])
  )
  for (const { name } of lookupBlocks) {
    lookupIdByName.set(
      name,
      makeUnique(`lookup_raw_${toStableIdPart(name)}`, usedLookupIds)
    )
  }
  const lookupCandidates: LookupCandidate[] = []

  for (const block of lookupBlocks) {
    const name = block.name
    const id = lookupIdByName.get(name)!
    positionByLookupId.set(id, block.start)
    const parsed = parseLookupStatements(
      block.body,
      id,
      featureOrigin,
      glyphClassIdByName,
      glyphClassGlyphsByName,
      markClassIdByName,
      lookupIdByName,
      registerInlineGlyphClass
    )
    const shape = getLookupShape(parsed.rules)
    if (parsed.unsupportedStatements.length > 0 || !shape) {
      unsupportedStatements.push(block.raw.trim())
    } else {
      lookupCandidates.push({
        raw: block.raw.trim(),
        record: toLookupRecord(
          {
            id,
            name,
            table: shape.table,
            lookupType: shape.lookupType,
            lookupFlag: parsed.lookupFlag,
            markAttachmentClassId: parsed.markAttachmentClassId,
            markFilteringSetClassId: parsed.markFilteringSetClassId,
            rules: parsed.rules,
          },
          lookupOrigin
        ),
      })
    }
    workingText = blankRange(workingText, block.start, block.end)
  }
  const partitionedLookupCandidates = partitionLookupCandidates(
    lookupCandidates,
    known.lookups.map(({ id }) => id)
  )
  lookups.push(
    ...partitionedLookupCandidates.valid.map((candidate) => candidate.record)
  )
  unsupportedStatements.push(
    ...partitionedLookupCandidates.invalid.map((candidate) => candidate.raw)
  )

  const knownLookupIdByName = new Map(
    [...known.lookups, ...lookups].map((lookup) => [lookup.name, lookup.id])
  )
  const usedLookupNames = new Set(lookups.map((lookup) => lookup.name))
  const defaultSystems = [...languageSystems.values(), ...projectSystems]
  if (defaultSystems.length === 0) {
    defaultSystems.push(makeLanguageSystem('DFLT', 'dflt'))
  }
  const blocksByTag = new Map<string, FeatureBlockEntries[]>()
  const paramsByTag = new Map<string, FeatureParams>()

  for (const [blockIndex, block] of collectFeatureBlocks(
    workingText
  ).entries()) {
    const tag = block.name
    const extractedParams = extractFeatureParamsFromBody(block.body, tag)
    unsupportedStatements.push(...extractedParams.unsupportedStatements)
    if (extractedParams.featureParams) {
      paramsByTag.set(tag, extractedParams.featureParams)
    }
    const entries: FeatureBlockEntries = new Map()
    blocksByTag.set(tag, [...(blocksByTag.get(tag) ?? []), entries])

    unsupportedStatements.push(
      ...parseFeatureBlock(extractedParams.body, {
        entries,
        defaultSystems,
        reportMisread: (statement) => misreadStatements.push(statement),
        findLookupId: (name) => knownLookupIdByName.get(name),
        parse: (body) => {
          const parsed = parseLookupStatements(
            body,
            DRAFT_LOOKUP_ID,
            featureOrigin,
            glyphClassIdByName,
            glyphClassGlyphsByName,
            markClassIdByName,
            knownLookupIdByName,
            registerInlineGlyphClass
          )
          return VERTICAL_FEATURES.has(tag) && version >= 3
            ? { ...parsed, rules: parsed.rules.map(toVerticalRule) }
            : parsed
        },
        commit: ({ name, rules, shape, ...lookup }) => {
          const stableTag = toStableIdPart(tag)
          const id = makeUnique(
            `lookup_raw_${stableTag}_${name ? toStableIdPart(name) : blockIndex}`,
            usedLookupIds
          )
          positionByLookupId.set(id, block.start)
          const lookupName =
            name ?? makeUnique(`raw_${tag}_${blockIndex}`, usedLookupNames)
          if (name) {
            if (usedLookupNames.has(name)) {
              unsupportedStatements.push(`lookup ${name}`)
            }
            usedLookupNames.add(name)
            knownLookupIdByName.set(name, id)
          }
          lookups.push(
            toLookupRecord(
              {
                id,
                name: lookupName,
                table: shape.table,
                lookupType: shape.lookupType,
                lookupFlag: lookup.lookupFlag,
                markAttachmentClassId: lookup.markAttachmentClassId,
                markFilteringSetClassId: lookup.markFilteringSetClassId,
                rules: rules.map((rule) => ({
                  ...rule,
                  id: rule.id.replace(DRAFT_LOOKUP_ID, id),
                })),
              },
              lookupOrigin
            )
          )
          return id
        },
      })
    )
    workingText = blankRange(workingText, block.start, block.end)
  }

  for (const [tag, blocks] of blocksByTag) {
    // Language statements only change what their own block registers.
    const entries: FeatureBlockEntries = new Map()
    for (const [key, entry] of blocks.flatMap((block) => [...block])) {
      const lookupIds = entries.get(key)?.lookupIds ?? []
      entries.set(key, {
        ...entry,
        lookupIds: [...new Set([...lookupIds, ...entry.lookupIds])],
      })
    }
    const stableTag = toStableIdPart(tag)
    const featureParams = paramsByTag.get(tag)
    const used = [...entries.values()].filter(
      ({ lookupIds }) => lookupIds.length > 0
    )
    features.push({
      id: `feature_raw_${stableTag}`,
      tag,
      isActive: true,
      ...(featureParams ? { featureParams } : {}),
      entries: used.map(({ script, language, lookupIds }) => ({
        id: `feature_entry_raw_${stableTag}_${toStableIdPart(script)}_${toStableIdPart(language)}`,
        script,
        language,
        lookupIds,
      })),
      origin: featureOrigin,
      meta: {
        sourceSectionId: RAW_FEATURE_TEXT_SOURCE_ID,
        classifiedFromRawFeatureText: true,
      },
    })
    for (const { script, language } of used) {
      const system = makeLanguageSystem(script, language)
      languageSystems.set(system.id, system)
    }
  }

  // Lookups apply in the order of the text.
  lookups.sort(
    (left, right) =>
      positionByLookupId.get(left.id)! - positionByLookupId.get(right.id)!
  )
  const leftovers = splitStatements(workingText)
  unsupportedStatements.push(...leftovers)

  return {
    languageSystems: [...languageSystems.values()],
    glyphClasses,
    markClasses: [...markClassById.values()],
    gdef,
    lookups,
    features,
    unsupportedStatements,
    misreadStatements,
  }
}

export const classifyRawFeatureTextSource = (
  state: OpenTypeFeaturesState,
  options: ClassifyRawFeatureTextOptions = {}
): OpenTypeFeaturesState => {
  const rawFeatureText = getRawFeatureText(state, {
    includeDisabled: false,
  })?.trim()
  const baseState = removeRawFeatureTextClassification(state)
  const sourceSections = baseState.sourceSections ?? []
  const sourceSection = sourceSections.find(
    (section) => section.id === RAW_FEATURE_TEXT_SOURCE_ID
  )
  if (!rawFeatureText || !sourceSection) {
    return baseState
  }

  const parsed = parseRawFeatureText(
    rawFeatureText,
    options.origin ??
      (sourceSection.origin === 'ufo-import' ? 'ufo-import' : 'manual-input'),
    baseState.features.length > 0 ? baseState.languagesystems : [],
    baseState,
    options.asVersion
  )
  if (options.asVersion === undefined) {
    parsed.unsupportedStatements.push(...parsed.misreadStatements)
  }
  const canCommitToModel =
    parsed.unsupportedStatements.length === 0 &&
    (parsed.features.length > 0 ||
      parsed.lookups.length > 0 ||
      parsed.glyphClasses.length > 0 ||
      parsed.markClasses.length > 0 ||
      Boolean(parsed.gdef) ||
      parsed.languageSystems.length > 0)

  if (!canCommitToModel) {
    return {
      ...baseState,
      diagnostics:
        parsed.unsupportedStatements.length > 0
          ? [
              ...(baseState.diagnostics ?? []),
              makeRawDiagnostic(parsed.unsupportedStatements),
            ]
          : baseState.diagnostics,
      sourceSections: sourceSections.map((section) =>
        section.id === RAW_FEATURE_TEXT_SOURCE_ID
          ? {
              ...section,
              stage: 'source',
              status: 'raw',
              recordRefs: [],
              meta: {
                ...section.meta,
                classifierVersion: RAW_CLASSIFIER_VERSION,
                classifiedIntoModel: false,
                preserveRawTextInGeneratedFea: true,
                unsupportedStatementCount: parsed.unsupportedStatements.length,
                unsupportedStatements: parsed.unsupportedStatements.slice(0, 5),
              },
            }
          : section
      ),
    }
  }

  const { added, state: merged } = mergeRawRecords(baseState, parsed)
  const recordRefs = [
    ...added.languageSystems.map((languageSystem) => ({
      kind: 'languageSystem' as const,
      id: languageSystem.id,
    })),
    ...added.glyphClasses.map((glyphClass) => ({
      kind: 'glyphClass' as const,
      id: glyphClass.id,
    })),
    ...added.markClasses.map((markClass) => ({
      kind: 'markClass' as const,
      id: markClass.id,
    })),
    ...(parsed.gdef ? [{ kind: 'gdef' as const, id: 'gdef' }] : []),
    ...added.lookups.map((lookup) => ({
      kind: 'lookup' as const,
      id: lookup.id,
      table: lookup.table,
    })),
    ...added.features.map((feature) => ({
      kind: 'feature' as const,
      id: feature.id,
    })),
  ]

  return {
    ...merged,
    gdef: parsed.gdef ?? baseState.gdef,
    sourceSections: sourceSections.map((section) =>
      section.id === RAW_FEATURE_TEXT_SOURCE_ID
        ? {
            ...section,
            stage: 'classified',
            status: 'classified',
            recordRefs,
            meta: {
              ...section.meta,
              classifierVersion: RAW_CLASSIFIER_VERSION,
              classifiedIntoModel: true,
              preserveRawTextInGeneratedFea: false,
              parsedFeatureCount: parsed.features.length,
              parsedLookupCount: parsed.lookups.length,
              parsedGlyphClassCount: parsed.glyphClasses.length,
              parsedMarkClassCount: parsed.markClasses.length,
              parsedGdef: Boolean(parsed.gdef),
              parsedLanguageSystemCount: parsed.languageSystems.length,
            },
          }
        : section
    ),
  }
}
