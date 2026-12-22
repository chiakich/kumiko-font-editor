import { createFontFingerprint } from '@/lib/openTypeFeatures/defaults'
import { makeDiagnostic } from '@/lib/openTypeFeatures/diagnostics'
import { createIncompleteRuleCheck } from '@/lib/openTypeFeatures/incompleteRules'
import {
  MISSING_GLYPH,
  listMissingGlyphs,
  listMissingMembers,
  listMissingRuleGlyphs,
  withoutMissingGlyphs,
} from '@/lib/openTypeFeatures/missingGlyphs'
import {
  getNestedLookupReferences,
  getRuleClassReferences,
  getRuleGlyphReferences,
  getRuleValueRecords,
  hasValueRecordValue,
} from '@/lib/openTypeFeatures/ruleReferences'
import type {
  FeatureDiagnostic,
  LookupRecord,
  OpenTypeFeaturesState,
  Rule,
} from '@/lib/openTypeFeatures/types'
import {
  isFourCharTag,
  isPaddedTag,
  isValidGlyphClassName,
  isValidGlyphName,
  isValidLookupName,
} from '@/lib/openTypeFeatures/validationNames'
import type { FontData } from '@/domain'

const sameFingerprint = (
  left: OpenTypeFeaturesState['fontFingerprint'],
  right: OpenTypeFeaturesState['fontFingerprint']
) =>
  Boolean(
    left &&
    right &&
    left.glyphOrderHash === right.glyphOrderHash &&
    left.cmapHash === right.cmapHash &&
    left.unitsPerEm === right.unitsPerEm &&
    left.glyphCount === right.glyphCount
  )

const validateRuleShape = (
  rule: Rule,
  lookup: LookupRecord,
  diagnostics: FeatureDiagnostic[]
) => {
  if (rule.kind === 'ligatureSubstitution') {
    if (rule.components.length < 2) {
      // Matches the serializer: a one-component "ligature" is dropped from
      // the generated FEA, so surface why instead of failing silently.
      diagnostics.push(
        makeDiagnostic(
          'error',
          'Ligature substitutions need at least two component glyphs.',
          { kind: 'rule', ruleId: rule.id },
          [rule.id, 'empty-components']
        )
      )
    }
    if (!rule.replacement) {
      diagnostics.push(
        makeDiagnostic(
          'error',
          'Ligature substitutions need exactly one replacement glyph.',
          { kind: 'rule', ruleId: rule.id },
          [rule.id, 'missing-replacement']
        )
      )
    }
  }

  if (rule.kind === 'alternateSubstitution' && rule.alternates.length === 0) {
    diagnostics.push(
      makeDiagnostic(
        'error',
        'Alternate substitutions need at least one alternate glyph.',
        { kind: 'rule', ruleId: rule.id },
        [rule.id, 'empty-alternates']
      )
    )
  }

  if (rule.kind === 'multipleSubstitution' && rule.replacement.length === 0) {
    diagnostics.push(
      makeDiagnostic(
        'error',
        'Multiple substitutions need at least one replacement glyph.',
        { kind: 'rule', ruleId: rule.id },
        [rule.id, 'empty-replacement']
      )
    )
  }

  if (rule.kind === 'pairPositioning') {
    if (
      !hasValueRecordValue(rule.firstValue) &&
      !hasValueRecordValue(rule.secondValue)
    ) {
      diagnostics.push(
        makeDiagnostic(
          'error',
          'Pair positioning rules need at least one value record.',
          { kind: 'rule', ruleId: rule.id },
          [rule.id, 'missing-values']
        )
      )
    }
  }

  if (
    (rule.kind === 'markToBase' || rule.kind === 'markToMark') &&
    Object.keys(rule.anchors).length === 0
  ) {
    diagnostics.push(
      makeDiagnostic(
        'error',
        'Mark positioning rules need at least one mark class anchor.',
        { kind: 'rule', ruleId: rule.id },
        [rule.id, 'missing-mark-anchors']
      )
    )
  }

  if (
    rule.kind === 'markToLigature' &&
    (rule.componentAnchors.length === 0 ||
      rule.componentAnchors.some(
        (componentAnchors) => Object.keys(componentAnchors).length === 0
      ))
  ) {
    diagnostics.push(
      makeDiagnostic(
        'error',
        'Mark-to-ligature rules need mark class anchors for every serialized component.',
        { kind: 'rule', ruleId: rule.id },
        [rule.id, 'missing-ligature-mark-anchors']
      )
    )
  }

  for (const value of getRuleValueRecords(rule)) {
    for (const numberValue of Object.values(value)) {
      if (numberValue !== undefined && !Number.isFinite(numberValue)) {
        diagnostics.push(
          makeDiagnostic(
            'error',
            `Rule ${rule.id} contains a non-finite positioning value.`,
            { kind: 'rule', ruleId: rule.id },
            [rule.id, 'non-finite-value']
          )
        )
      }
    }
  }

  if (!lookup.editable) {
    diagnostics.push(
      makeDiagnostic(
        'warning',
        'This lookup can be inspected but not visually edited yet.',
        { kind: 'lookup', lookupId: lookup.id },
        [lookup.id, 'readonly']
      )
    )
  }
}

const validateMarkAnchorMap = (
  rule: Rule,
  anchors: Record<string, { x: number; y: number }>,
  markClassIds: Set<string>,
  diagnostics: FeatureDiagnostic[]
) => {
  for (const [markClassId, anchor] of Object.entries(anchors)) {
    if (!markClassIds.has(markClassId)) {
      diagnostics.push(
        makeDiagnostic(
          'error',
          `Rule references missing mark class "${markClassId}".`,
          { kind: 'rule', ruleId: rule.id },
          [rule.id, markClassId, 'missing-mark-class']
        )
      )
    }
    if (!Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) {
      diagnostics.push(
        makeDiagnostic(
          'error',
          `Rule ${rule.id} contains a non-finite mark anchor coordinate.`,
          { kind: 'rule', ruleId: rule.id },
          [rule.id, markClassId, 'invalid-mark-anchor']
        )
      )
    }
  }
}

const validateRuleMarkAnchors = (
  rule: Rule,
  markClassIds: Set<string>,
  diagnostics: FeatureDiagnostic[]
) => {
  if (rule.kind === 'markToBase' || rule.kind === 'markToMark') {
    validateMarkAnchorMap(rule, rule.anchors, markClassIds, diagnostics)
  }
  if (rule.kind === 'markToLigature') {
    for (const anchors of rule.componentAnchors) {
      validateMarkAnchorMap(rule, anchors, markClassIds, diagnostics)
    }
  }
}

export const validateFeatures = (
  state: OpenTypeFeaturesState,
  fontData: FontData
) => {
  const diagnostics: FeatureDiagnostic[] = []
  const glyphIds = new Set(Object.keys(fontData.glyphs))
  const classIds = new Set(
    state.glyphClasses.map((glyphClass) => glyphClass.id)
  )
  const markClassIds = new Set(
    state.markClasses.map((markClass) => markClass.id)
  )
  const lookupIds = new Set(state.lookups.map((lookup) => lookup.id))
  const lookupNames = new Set<string>()
  const isIncomplete = createIncompleteRuleCheck(state)
  const hasGlyph = (id: string) => glyphIds.has(id)
  const listMissing = (name: string) => listMissingGlyphs(name, hasGlyph)
  const written = withoutMissingGlyphs(state, hasGlyph)
  const isIncompleteInFont = createIncompleteRuleCheck(written)
  const writtenRuleIds = new Set(
    written.lookups.flatMap(({ rules }) =>
      rules.filter((rule) => !isIncompleteInFont(rule)).map(({ id }) => id)
    )
  )
  // Naming one of these in a contextual rule would not compile.
  const unwrittenLookupIds = new Set(
    state.lookups
      .filter((lookup) => lookup.editable && lookup.rules.every(isIncomplete))
      .map((lookup) => lookup.id)
  )

  for (const languageSystem of state.languagesystems) {
    if (
      !isPaddedTag(languageSystem.script) ||
      !isPaddedTag(languageSystem.language)
    ) {
      diagnostics.push(
        makeDiagnostic(
          'error',
          'Language system script and language tags must be 1 to 4 characters.',
          { kind: 'global' },
          [languageSystem.id, 'tag-length']
        )
      )
    }
  }

  for (const feature of state.features) {
    if (!isFourCharTag(feature.tag)) {
      diagnostics.push(
        makeDiagnostic(
          'error',
          `Feature tag "${feature.tag}" must be 4 characters.`,
          { kind: 'feature', featureId: feature.id },
          [feature.id, 'tag-length']
        )
      )
    }
    for (const entry of feature.entries) {
      for (const lookupId of entry.lookupIds) {
        if (!lookupIds.has(lookupId)) {
          diagnostics.push(
            makeDiagnostic(
              'error',
              `Feature "${feature.tag}" references missing lookup "${lookupId}".`,
              { kind: 'feature', featureId: feature.id },
              [feature.id, lookupId, 'missing-lookup']
            )
          )
        }
      }
    }
  }

  for (const glyphClass of state.glyphClasses) {
    if (!isValidGlyphClassName(glyphClass.name)) {
      diagnostics.push(
        makeDiagnostic(
          'error',
          `Glyph class name "${glyphClass.name}" is not valid FEA syntax.`,
          { kind: 'class', classId: glyphClass.id },
          [glyphClass.id, 'invalid-name']
        )
      )
    }
    if (glyphClass.glyphs.length === 0) {
      diagnostics.push(
        makeDiagnostic(
          'error',
          `Glyph class "${glyphClass.name}" must not be empty.`,
          { kind: 'class', classId: glyphClass.id },
          [glyphClass.id, 'empty']
        )
      )
    }
    for (const glyph of listMissingMembers(glyphClass.glyphs, hasGlyph)) {
      diagnostics.push(
        makeDiagnostic(
          'warning',
          `Glyph class "${glyphClass.name}" names "${glyph}", which is not in the font.`,
          { kind: 'class', classId: glyphClass.id },
          [glyphClass.id, glyph, MISSING_GLYPH]
        )
      )
    }
  }

  for (const lookup of state.lookups) {
    if (!isValidLookupName(lookup.name)) {
      diagnostics.push(
        makeDiagnostic(
          'error',
          `Lookup name "${lookup.name}" is not valid FEA syntax.`,
          { kind: 'lookup', lookupId: lookup.id },
          [lookup.id, 'invalid-name']
        )
      )
    }
    if (lookupNames.has(lookup.name)) {
      diagnostics.push(
        makeDiagnostic(
          'error',
          `Lookup name "${lookup.name}" is used more than once.`,
          { kind: 'lookup', lookupId: lookup.id },
          [lookup.id, 'duplicate-name']
        )
      )
    }
    lookupNames.add(lookup.name)

    for (const rule of lookup.rules) {
      if (isIncomplete(rule)) {
        diagnostics.push(
          makeDiagnostic(
            'warning',
            'This rule is not finished, so it is left out of the font.',
            { kind: 'rule', ruleId: rule.id },
            [rule.id, 'incomplete']
          )
        )
        continue
      }
      const missing = listMissingRuleGlyphs(rule, hasGlyph)
      for (const glyph of missing) {
        diagnostics.push(
          makeDiagnostic(
            'warning',
            `This rule names "${glyph}", which is not in the font.`,
            { kind: 'rule', ruleId: rule.id },
            [rule.id, glyph, MISSING_GLYPH]
          )
        )
      }
      const isLeftOut = !writtenRuleIds.has(rule.id)
      if (isLeftOut) {
        diagnostics.push(
          makeDiagnostic(
            'warning',
            'This rule needs glyphs that are not in the font, so it is left out.',
            { kind: 'rule', ruleId: rule.id },
            [rule.id, 'left-out']
          )
        )
        continue
      }
      validateRuleShape(rule, lookup, diagnostics)
      validateRuleMarkAnchors(rule, markClassIds, diagnostics)

      for (const glyphName of getRuleGlyphReferences(rule)) {
        if (glyphIds.has(glyphName) && !isValidGlyphName(glyphName)) {
          diagnostics.push(
            makeDiagnostic(
              'error',
              `Rule references invalid glyph "${glyphName}".`,
              { kind: 'rule', ruleId: rule.id },
              [rule.id, glyphName, 'invalid-glyph']
            )
          )
        }
      }

      for (const classId of getRuleClassReferences(rule)) {
        if (!classIds.has(classId)) {
          diagnostics.push(
            makeDiagnostic(
              'error',
              `Rule references missing glyph class "${classId}".`,
              { kind: 'rule', ruleId: rule.id },
              [rule.id, classId, 'missing-class']
            )
          )
        }
      }

      for (const nestedLookupId of getNestedLookupReferences(rule)) {
        if (!lookupIds.has(nestedLookupId)) {
          diagnostics.push(
            makeDiagnostic(
              'error',
              `Contextual rule references missing lookup "${nestedLookupId}".`,
              { kind: 'rule', ruleId: rule.id },
              [rule.id, nestedLookupId, 'missing-nested-lookup']
            )
          )
        } else if (unwrittenLookupIds.has(nestedLookupId)) {
          diagnostics.push(
            makeDiagnostic(
              'error',
              `Contextual rule uses lookup "${nestedLookupId}", which has no finished rules.`,
              { kind: 'rule', ruleId: rule.id },
              [rule.id, nestedLookupId, 'empty-nested-lookup']
            )
          )
        }
      }

      if (rule.meta.dirty) {
        diagnostics.push(
          makeDiagnostic(
            'warning',
            'This auto-generated rule is dirty and should be reviewed.',
            { kind: 'rule', ruleId: rule.id },
            [rule.id, 'dirty']
          )
        )
      }
    }
  }

  for (const markClass of state.markClasses) {
    if (!isValidGlyphClassName(markClass.name)) {
      diagnostics.push(
        makeDiagnostic(
          'error',
          `Mark class name "${markClass.name}" is not valid FEA syntax.`,
          { kind: 'global' },
          [markClass.id, 'invalid-name']
        )
      )
    }
    for (const mark of markClass.marks) {
      for (const glyph of listMissing(mark.glyph)) {
        diagnostics.push(
          makeDiagnostic(
            'warning',
            `Mark class "${markClass.name}" names "${glyph}", which is not in the font.`,
            { kind: 'global' },
            [markClass.id, glyph, MISSING_GLYPH]
          )
        )
      }
      if (!Number.isFinite(mark.anchor.x) || !Number.isFinite(mark.anchor.y)) {
        diagnostics.push(
          makeDiagnostic(
            'error',
            `Mark class "${markClass.name}" has a non-finite anchor coordinate.`,
            { kind: 'global' },
            [markClass.id, mark.glyph, 'invalid-anchor']
          )
        )
      }
    }
  }

  if (state.unsupportedLookups.length > 0) {
    diagnostics.push(
      makeDiagnostic(
        'warning',
        'Some imported OpenType lookups are not editable or not representable. Rebuilding layout tables may remove them.',
        { kind: 'global' },
        ['unsupported-lookups']
      )
    )
  }

  if (
    state.fontFingerprint &&
    !sameFingerprint(state.fontFingerprint, createFontFingerprint(fontData))
  ) {
    diagnostics.push(
      makeDiagnostic(
        'warning',
        'The feature model was created for an earlier glyph order, cmap, or metrics state.',
        { kind: 'global' },
        ['font-fingerprint-mismatch']
      )
    )
  }

  return diagnostics
}
