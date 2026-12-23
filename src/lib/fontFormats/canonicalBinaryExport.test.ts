import { describe, it, expect } from 'vitest'
import {
  deriveStatAxisLabels,
  findIncompatibleMasterGlyphs,
} from './canonicalBinaryExport'
import type {
  FontAxis,
  FontExportInstance,
  GlyphData,
  PathNode,
} from '@/domain'

const on = (x: number, y: number, id: string): PathNode => ({
  id,
  x,
  y,
  kind: 'oncurve',
  segmentType: 'line',
})

const makeMasterGlyph = (id: string, nodeCount: number): GlyphData => ({
  id,
  name: id,
  unicodes: [],
  activeLayerId: 'public.default',
  layerOrder: ['public.default'],
  layers: {
    'public.default': {
      id: 'public.default',
      name: 'public.default',
      type: 'master',
      associatedMasterId: 'public.default',
      paths: [
        {
          id: 'p0',
          nodes: Array.from({ length: nodeCount }, (_, i) =>
            on(i * 10, 0, `n${i}`)
          ),
          closed: true,
        },
      ],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { lsb: 0, rsb: 0, width: 500 },
    },
  },
})

describe('findIncompatibleMasterGlyphs', () => {
  it('flags glyphs whose masters differ in node count', () => {
    const glyphs = [makeMasterGlyph('A', 4)]
    const result = findIncompatibleMasterGlyphs(glyphs, [
      { glyphs: [makeMasterGlyph('A', 4)] },
      { glyphs: [makeMasterGlyph('A', 5)] },
    ])
    expect(result).toEqual(['A'])
  })

  it('passes structurally identical masters', () => {
    const glyphs = [makeMasterGlyph('A', 4)]
    const result = findIncompatibleMasterGlyphs(glyphs, [
      { glyphs: [makeMasterGlyph('A', 4)] },
      { glyphs: [makeMasterGlyph('A', 4)] },
    ])
    expect(result).toEqual([])
  })
})

describe('deriveStatAxisLabels', () => {
  const axis = (
    name: string,
    tag: string,
    min: number,
    def: number,
    max: number
  ): FontAxis => ({
    name,
    label: name,
    tag,
    minValue: min,
    defaultValue: def,
    maxValue: max,
  })

  const instance = (
    styleName: string,
    location: Record<string, number>,
    customData?: Record<string, unknown>
  ): FontExportInstance => ({
    id: styleName,
    name: styleName,
    styleName,
    location,
    export: true,
    ...(customData ? { customData } : {}),
  })

  const weight = axis('Weight', 'wght', 400, 400, 700)
  const width = axis('Width', 'wdth', 75, 100, 100)

  it('labels each axis from single-axis instances with an elidable default', () => {
    const labels = deriveStatAxisLabels(
      [weight, width],
      [
        instance('Regular', { Weight: 400, Width: 100 }),
        instance('SemiBold', { Weight: 600, Width: 100 }),
        instance('Bold', { Weight: 700, Width: 100 }),
        instance('Condensed', { Weight: 400, Width: 75 }),
        // Mixed-axis instance must NOT contribute to either axis' labels.
        instance('Bold Condensed', { Weight: 700, Width: 75 }),
      ]
    )
    expect(labels.Weight).toEqual([
      { name: 'Regular', value: 400, elidable: true },
      { name: 'SemiBold', value: 600, elidable: undefined },
      { name: 'Bold', value: 700, elidable: undefined },
    ])
    expect(labels.Width).toEqual([
      { name: 'Condensed', value: 75, elidable: undefined },
      { name: 'Regular', value: 100, elidable: true },
    ])
  })

  it.each([
    [
      ['Light', 'Bold', 'Light Condensed'],
      ['Light', 'Bold'],
      ['Condensed', 'Regular'],
    ],
    [
      ['Semi Bold Wide', 'Extra Bold Wide', 'Semi Bold'],
      ['Semi Bold', 'Extra Bold'],
      ['Regular', 'Wide'],
    ],
    [
      ['Condensed', 'Bold Condensed', 'Regular'],
      ['Regular', 'Bold'],
      ['Regular', 'Condensed'],
    ],
  ])(
    'names the values of each axis without the words of the other: %s',
    ([normal, bold, narrow], weights, widths) => {
      const labels = deriveStatAxisLabels(
        [weight, width],
        [
          instance(normal, { Weight: 400, Width: 100 }),
          instance(bold, { Weight: 700, Width: 100 }),
          instance(narrow, { Weight: 400, Width: 75 }),
        ]
      )
      expect(labels.Weight.map(({ name }) => name)).toEqual(weights)
      expect(labels.Width.map(({ name }) => name)).toEqual(widths)
      for (const { name, elidable } of [...labels.Weight, ...labels.Width]) {
        expect(Boolean(elidable)).toBe(name === 'Regular')
      }
    }
  )

  it('leaves out one name of an axis at most', () => {
    const labels = deriveStatAxisLabels(
      [weight],
      [
        instance('Normal', { Weight: 350 }),
        instance('Regular', { Weight: 400 }),
        instance('Bold', { Weight: 700 }),
      ]
    )
    expect(
      labels.Weight.filter(({ elidable }) => elidable).map(({ name }) => name)
    ).toEqual(['Regular'])
  })

  it('keeps "Extra" with the word that it belongs to', () => {
    const labels = deriveStatAxisLabels(
      [weight, { ...width, minValue: 62, defaultValue: 62 }],
      [
        instance('Extra Condensed', { Weight: 400, Width: 62 }),
        instance('Extra Condensed Bold', { Weight: 700, Width: 62 }),
        instance('Regular', { Weight: 400, Width: 100 }),
      ]
    )
    expect(labels.Weight.map(({ name }) => name)).toEqual(['Regular', 'Bold'])
    expect(labels.Width.map(({ name }) => name)).toEqual([
      'Extra Condensed',
      'Regular',
    ])
  })

  it('does not take a width called Normal for a weight', () => {
    const labels = deriveStatAxisLabels(
      [weight, width],
      [
        instance('Normal Light', { Weight: 400, Width: 100 }),
        instance('Normal Bold', { Weight: 700, Width: 100 }),
        instance('Condensed Light', { Weight: 400, Width: 75 }),
        instance('Condensed bold', { Weight: 700, Width: 75 }),
      ]
    )
    expect(labels.Weight.map(({ name }) => name)).toEqual(['Light', 'Bold'])
    expect(labels.Width.map(({ name }) => name)).toEqual([
      'Condensed',
      'Normal',
    ])
  })

  it.each([
    [['細體', '粗體', '圓細體', '圓粗體']],
    [['Condensed Light', 'Condensed Bold', 'Light', 'Heavy']],
  ])('names nothing when the names would not add up: %s', (names) => {
    const places = [
      { Weight: 400, Width: 100 },
      { Weight: 700, Width: 100 },
      { Weight: 400, Width: 75 },
      { Weight: 700, Width: 75 },
    ]
    expect(
      deriveStatAxisLabels(
        [weight, width],
        names.map((name, index) => instance(name, places[index]))
      )
    ).toEqual({})
  })

  it('labels the values that the user sees', () => {
    const mapped: FontAxis = {
      ...axis('Weight', 'wght', 300, 300, 700),
      mapping: [
        [300, 60],
        [500, 100],
        [700, 180],
      ],
    }
    const labels = deriveStatAxisLabels(
      [mapped],
      [instance('Light', { Weight: 60 }), instance('Medium', { Weight: 100 })]
    )
    expect(labels.Weight).toEqual([
      { name: 'Light', value: 300, elidable: undefined },
      { name: 'Medium', value: 500, elidable: undefined },
    ])
  })

  it('honors the "Style Name as STAT entry" override for mixed-axis instances', () => {
    const labels = deriveStatAxisLabels(
      [weight, width],
      [
        instance(
          'Display',
          { Weight: 700, Width: 75 },
          {
            'Style Name as STAT entry': 'wght',
          }
        ),
      ]
    )
    expect(labels.Weight).toEqual([
      { name: 'Display', value: 700, elidable: undefined },
    ])
    expect(labels.Width).toBeUndefined()
  })
})
