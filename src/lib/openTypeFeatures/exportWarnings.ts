import type { CompilerRuntimeStatus } from '@/lib/openTypeFeatures/compilerTypes'
import { createIncompleteRuleCheck } from '@/lib/openTypeFeatures/incompleteRules'
import { MISSING_GLYPH } from '@/lib/openTypeFeatures/missingGlyphs'
import { hasRawFeatureText } from '@/lib/openTypeFeatures/rawFeatureSnippets'
import type {
  FeatureDiagnostic,
  OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures/types'

export type OpenTypeExportWarningSeverity = 'info' | 'warning' | 'error'

export type OpenTypeExportWarningCode =
  | 'validation-errors'
  | 'unfinished-rules'
  | 'missing-glyphs'
  | 'compiler-runtime-not-configured'
  | 'unsupported-lookups'
  | 'feature-variations'

export interface OpenTypeExportWarning {
  id: string
  code: OpenTypeExportWarningCode
  severity: OpenTypeExportWarningSeverity
  title: string
  message: string
  details?: string[]
}

interface DeriveExportWarningsOptions {
  compilerRuntimeStatus?: CompilerRuntimeStatus
  diagnostics: FeatureDiagnostic[]
  hasGeneratedFeatureEdits?: boolean
}

const countErrors = (diagnostics: FeatureDiagnostic[]) =>
  diagnostics.filter((diagnostic) => diagnostic.severity === 'error').length

const hasFeatureEntry = (state: OpenTypeFeaturesState) =>
  state.features.some((feature) =>
    feature.entries.some((entry) => entry.lookupIds.length > 0)
  )

export const hasManagedFeatureEdits = (state: OpenTypeFeaturesState) =>
  hasFeatureEntry(state) ||
  state.lookups.some((lookup) => lookup.rules.length > 0) ||
  state.glyphClasses.length > 0 ||
  state.markClasses.length > 0 ||
  state.anchors.length > 0 ||
  hasRawFeatureText(state)

export const hasBlockingExportWarnings = (warnings: OpenTypeExportWarning[]) =>
  warnings.some((warning) => warning.severity === 'error')

const getManagedEdits = (
  state: OpenTypeFeaturesState,
  hasGeneratedFeatureEdits?: boolean
) => hasGeneratedFeatureEdits ?? hasManagedFeatureEdits(state)

export const needsOpenTypeFeatureCompilationForBinaryExport = (
  state: OpenTypeFeaturesState,
  options: { hasGeneratedFeatureEdits?: boolean } = {}
) => getManagedEdits(state, options.hasGeneratedFeatureEdits)

const getValidationWarning = (
  diagnostics: FeatureDiagnostic[]
): OpenTypeExportWarning | null => {
  const errorCount = countErrors(diagnostics)
  if (errorCount === 0) {
    return null
  }

  return {
    id: 'open-type-export-validation-errors',
    code: 'validation-errors',
    severity: 'error',
    title: 'OpenType feature state has errors',
    message: `${errorCount} validation error${
      errorCount === 1 ? '' : 's'
    } must be fixed before feature compilation or export can run.`,
  }
}

const getUnfinishedRulesWarning = (
  state: OpenTypeFeaturesState
): OpenTypeExportWarning | null =>
  state.lookups.some((lookup) =>
    lookup.rules.some(createIncompleteRuleCheck(state))
  )
    ? {
        id: 'open-type-export-unfinished-rules',
        code: 'unfinished-rules',
        severity: 'warning',
        title: 'Some feature rules are not finished',
        message:
          'These rules are left out of the font. The feature workspace marks them.',
      }
    : null

const getMissingGlyphsWarning = (
  diagnostics: FeatureDiagnostic[]
): OpenTypeExportWarning | null =>
  diagnostics.some(({ id }) => id.endsWith(MISSING_GLYPH))
    ? {
        id: 'open-type-export-missing-glyphs',
        code: 'missing-glyphs',
        severity: 'warning',
        title: 'Some feature rules name glyphs the font does not have',
        message:
          'The font is exported without these glyphs in its rules. Rules that need them are left out.',
      }
    : null

const getCompilerRuntimeWarning = (
  state: OpenTypeFeaturesState,
  hasEdits: boolean,
  compilerRuntimeStatus?: CompilerRuntimeStatus
): OpenTypeExportWarning | null => {
  if (
    !compilerRuntimeStatus ||
    compilerRuntimeStatus.canCompile ||
    !needsOpenTypeFeatureCompilationForBinaryExport(state, {
      hasGeneratedFeatureEdits: hasEdits,
    })
  ) {
    return null
  }

  return {
    id: 'open-type-export-compiler-runtime-not-configured',
    code: 'compiler-runtime-not-configured',
    severity: 'warning',
    title: 'Feature compilation is not configured',
    message:
      'Binary font export cannot include current Kumiko OpenType feature edits until an offline feature compiler runtime is configured. Export UFO ZIP to keep them.',
  }
}

const getUnsupportedWarning = (
  state: OpenTypeFeaturesState
): OpenTypeExportWarning | null => {
  if (state.unsupportedLookups.length === 0) {
    return null
  }

  return {
    id: 'open-type-export-unsupported-lookups',
    code: 'unsupported-lookups',
    severity: 'warning',
    title: 'Some imported rules are left out',
    message:
      'Kumiko cannot read these lookups of the imported font, so the exported font does not have them.',
    details: state.unsupportedLookups.map(
      (lookup) =>
        `${lookup.table} lookup ${lookup.lookupIndex}: ${lookup.reason}`
    ),
  }
}

const getFeatureVariationWarning = (
  diagnostics: FeatureDiagnostic[]
): OpenTypeExportWarning | null => {
  const featureVariationDiagnostics = diagnostics.filter((diagnostic) =>
    diagnostic.id.includes('feature-variations-present')
  )
  if (featureVariationDiagnostics.length === 0) {
    return null
  }

  return {
    id: 'open-type-export-feature-variations',
    code: 'feature-variations',
    severity: 'warning',
    title: 'Feature changes along an axis are left out',
    message:
      'The imported font changes some features at certain weights or widths (FeatureVariations). The exported font does not.',
  }
}

export const deriveOpenTypeExportWarnings = (
  state: OpenTypeFeaturesState,
  options: DeriveExportWarningsOptions
) => {
  const hasEdits = getManagedEdits(state, options.hasGeneratedFeatureEdits)
  return [
    getValidationWarning(options.diagnostics),
    getUnfinishedRulesWarning(state),
    getMissingGlyphsWarning(options.diagnostics),
    getCompilerRuntimeWarning(state, hasEdits, options.compilerRuntimeStatus),
    getUnsupportedWarning(state),
    getFeatureVariationWarning(options.diagnostics),
  ].filter((warning): warning is OpenTypeExportWarning => Boolean(warning))
}
