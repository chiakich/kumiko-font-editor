import { describe, expect, it } from 'vitest'
import { createCompilerRuntimeStatus } from '@/lib/openTypeFeatures/compilerRuntimePlan'
import { createEmptyOpenTypeFeaturesState } from '@/lib/openTypeFeatures/defaults'
import {
  deriveOpenTypeExportWarnings,
  needsOpenTypeFeatureCompilationForBinaryExport,
} from '@/lib/openTypeFeatures/exportWarnings'
import { makeStateWithRule } from './openTypeFeatureTestHelpers'

describe('OpenType binary export compiler gate', () => {
  it('requires compiler runtime for managed binary feature edits', () => {
    const state = makeStateWithRule({
      id: 'rule_f_i',
      kind: 'ligatureSubstitution',
      components: ['f', 'i'],
      replacement: 'f_i',
      meta: { origin: 'manual' },
    })

    expect(needsOpenTypeFeatureCompilationForBinaryExport(state)).toBe(true)
    expect(
      needsOpenTypeFeatureCompilationForBinaryExport(
        createEmptyOpenTypeFeaturesState()
      )
    ).toBe(false)
  })

  it('warns when binary feature compilation would need an unavailable runtime', () => {
    const warnings = deriveOpenTypeExportWarnings(
      makeStateWithRule({
        id: 'rule_f_i',
        kind: 'ligatureSubstitution',
        components: ['f', 'i'],
        replacement: 'f_i',
        meta: { origin: 'manual' },
      }),
      {
        compilerRuntimeStatus: createCompilerRuntimeStatus('not-configured'),
        diagnostics: [],
      }
    )

    expect(
      warnings.some(
        (warning) => warning.code === 'compiler-runtime-not-configured'
      )
    ).toBe(true)
  })

  it('says which imported lookups the exported font will not have', () => {
    const warnings = deriveOpenTypeExportWarnings(
      {
        ...createEmptyOpenTypeFeaturesState(),
        unsupportedLookups: [
          {
            id: 'unsupported_gsub_0',
            table: 'GSUB',
            lookupIndex: 0,
            lookupType: 6,
            subtableFormats: [3],
            reason: 'Not readable yet.',
            rawSummary: 'GSUB type 6 formats 3',
            preserveMode: 'drop-on-rebuild',
            provenance: { table: 'GSUB', lookupIndex: 0, lookupType: 6 },
          },
        ],
      },
      {
        compilerRuntimeStatus: createCompilerRuntimeStatus(),
        diagnostics: [
          {
            id: 'binary-extractor-gsub-feature-variations-present',
            severity: 'warning',
            message: 'GSUB FeatureVariations table is present.',
            target: { kind: 'global' },
          },
        ],
      }
    )
    expect(warnings.map(({ code }) => code)).toEqual([
      'unsupported-lookups',
      'feature-variations',
    ])
    expect(warnings[0]!.details).toEqual(['GSUB lookup 0: Not readable yet.'])
  })

  it('compiles features of projects that were set to keep the imported tables', () => {
    const state = {
      ...makeStateWithRule({
        id: 'rule_f_i',
        kind: 'ligatureSubstitution',
        components: ['f', 'i'],
        replacement: 'f_i',
        meta: { origin: 'manual' },
      }),
      exportPolicy: 'preserve-compiled-layout-tables',
    }
    expect(needsOpenTypeFeatureCompilationForBinaryExport(state)).toBe(true)
  })
})
