import { generateFea } from '@/lib/openTypeFeatures'
import {
  makePairClassSubtable,
  makePairWithZeroSubtable,
} from './helpers/pairClassFixtures'
import { describe, expect, it } from 'vitest'
import { extractBinaryFeatures } from '@/lib/openTypeFeatures/extractBinaryFeatures'
import {
  makeExtensionSinglePositioningSubtable,
  makeGposTable,
  makeGposTableWithSubtables,
  makePairPositioningSubtable,
  makeSfnt,
  makeSinglePositioningSubtable,
  makeUnsupportedPositioningSubtable,
} from './helpers/layoutTableFixtures'

describe('GPOS binary inventory', () => {
  it('extracts editable GPOS SinglePos rules from straightforward subtables', () => {
    const state = extractBinaryFeatures(
      makeSfnt([
        {
          tag: 'GPOS',
          data: makeGposTable('mark', 1, makeSinglePositioningSubtable()),
        },
      ]),
      null,
      ['.notdef', 'acutecomb']
    )

    expect(state.unsupportedLookups).toEqual([])
    expect(state.lookups).toMatchObject([
      {
        id: 'lookup_gpos_0',
        lookupType: 'singlePos',
        editable: true,
        origin: 'imported',
        rules: [
          {
            kind: 'singlePositioning',
            target: { kind: 'glyph', glyph: 'acutecomb' },
            value: { xAdvance: -50 },
            meta: {
              origin: 'imported',
              provenance: {
                table: 'GPOS',
                lookupIndex: 0,
                lookupType: 1,
                subtableIndex: 0,
                subtableFormat: 1,
              },
            },
          },
        ],
      },
    ])
  })

  it('extracts editable GPOS rules through ExtensionPos wrappers', () => {
    const state = extractBinaryFeatures(
      makeSfnt([
        {
          tag: 'GPOS',
          data: makeGposTable(
            'mark',
            9,
            makeExtensionSinglePositioningSubtable()
          ),
        },
      ]),
      null,
      ['.notdef', 'acutecomb']
    )

    expect(state.unsupportedLookups).toEqual([])
    expect(state.lookups).toMatchObject([
      {
        id: 'lookup_gpos_0',
        lookupType: 'extensionPos',
        editable: true,
        origin: 'imported',
        meta: {
          extensionLookupUnwrappedForEditing: true,
          extensionWrapperRebuildPolicy: 'rebuild-equivalent-rules',
        },
        diagnostics: [
          {
            id: 'feature-diagnostic-info-gpos-parser-lookup-0-extension-wrapper-rebuild',
            severity: 'info',
            message: expect.stringContaining('ExtensionPos wrapper'),
          },
        ],
        rules: [
          {
            kind: 'singlePositioning',
            target: { kind: 'glyph', glyph: 'acutecomb' },
            value: { xAdvance: -50 },
            meta: {
              origin: 'imported',
              reason: 'Reconstructed from a GPOS ExtensionPos wrapper.',
              provenance: {
                table: 'GPOS',
                lookupIndex: 0,
                lookupType: 9,
                subtableIndex: 0,
                subtableFormat: 1,
              },
            },
          },
        ],
      },
    ])
    expect(state.sourceSections[0]).toMatchObject({
      meta: {
        extensionLookupCount: 1,
        extensionLookupIds: ['lookup_gpos_0'],
      },
      recordRefs: expect.arrayContaining([
        {
          kind: 'diagnostic',
          id: 'feature-diagnostic-info-gpos-parser-lookup-0-extension-wrapper-rebuild',
          table: 'GPOS',
        },
      ]),
    })
  })

  it('preserves partially reconstructed GPOS lookups as unsupported', () => {
    const state = extractBinaryFeatures(
      makeSfnt([
        {
          tag: 'GPOS',
          data: makeGposTableWithSubtables('mark', 1, [
            makeSinglePositioningSubtable(),
            makeUnsupportedPositioningSubtable(),
          ]),
        },
      ]),
      null,
      ['.notdef', 'acutecomb']
    )

    expect(state.lookups).toMatchObject([
      {
        id: 'lookup_gpos_0',
        lookupType: 'singlePos',
        editable: false,
        origin: 'unsupported',
        rules: [],
      },
    ])
    expect(state.unsupportedLookups).toMatchObject([
      {
        id: 'unsupported_gpos_0',
        table: 'GPOS',
        lookupIndex: 0,
        lookupType: 1,
        subtableFormats: [1, 3],
        reason:
          'One or more GPOS subtables could not be reconstructed as editable rules.',
        preserveMode: 'preserve-if-unchanged',
      },
    ])
    expect(state.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'feature-diagnostic-warning-gpos-parser-lookup-0-subtable-1-unsupported',
          severity: 'warning',
          target: { kind: 'lookup', lookupId: 'lookup_gpos_0' },
        }),
      ])
    )
    expect(state.sourceSections[0]).toMatchObject({
      id: 'source_compiled_gpos',
      status: 'inventoried',
      preservationPolicy: 'preserve-if-unchanged',
    })
    expect(state.sourceSections[0]?.recordRefs).toEqual(
      expect.arrayContaining([
        { kind: 'lookup', id: 'lookup_gpos_0', table: 'GPOS' },
        { kind: 'unsupportedLookup', id: 'unsupported_gpos_0', table: 'GPOS' },
        {
          kind: 'diagnostic',
          id: 'feature-diagnostic-warning-gpos-parser-lookup-0-subtable-1-unsupported',
          table: 'GPOS',
        },
      ])
    )
  })

  it('extracts editable GPOS PairPos glyph-pair rules from straightforward subtables', () => {
    const state = extractBinaryFeatures(
      makeSfnt([
        {
          tag: 'GPOS',
          data: makeGposTable('kern', 2, makePairPositioningSubtable()),
        },
      ]),
      null,
      ['.notdef', 'A', 'V']
    )

    expect(state.unsupportedLookups).toEqual([])
    expect(state.lookups).toMatchObject([
      {
        id: 'lookup_gpos_0',
        lookupType: 'pairPos',
        editable: true,
        origin: 'imported',
        rules: [
          {
            kind: 'pairPositioning',
            left: { kind: 'glyph', glyph: 'A' },
            right: { kind: 'glyph', glyph: 'V' },
            firstValue: { xAdvance: -80 },
            meta: {
              origin: 'imported',
              provenance: {
                table: 'GPOS',
                lookupIndex: 0,
                lookupType: 2,
                subtableIndex: 0,
                subtableFormat: 1,
              },
            },
          },
        ],
      },
    ])
  })

  it.each([
    [
      'the glyphs of class 0 and those not covered out of a class',
      makePairClassSubtable(),
      'pos @GPOS_0_0_left_1 @GPOS_0_0_right_1 -80;',
      ['@GPOS_0_0_left_1 = [A];', '@GPOS_0_0_right_1 = [B];'],
    ],
    [
      'the pairs that are an exception with no kerning',
      makePairWithZeroSubtable(),
      'pos A B <0 0 0 0>;',
      ['pos A C -30;'],
    ],
  ])('keeps %s', (_, subtable, rule, others) => {
    const state = extractBinaryFeatures(
      makeSfnt([{ tag: 'GPOS', data: makeGposTable('kern', 2, subtable) }]),
      null,
      ['.notdef', 'A', 'B', 'C']
    )
    expect(state.unsupportedLookups).toEqual([])
    const { text } = generateFea(state)
    for (const line of [rule, ...others]) expect(text).toContain(line)
    expect(text.match(/^ *pos /gm)).toHaveLength(
      others.filter((line) => line.startsWith('pos')).length + 1
    )
  })
})
