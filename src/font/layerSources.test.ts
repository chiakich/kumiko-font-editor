import { expect, it } from 'vitest'
import type { FontSource, GlyphData, GlyphLayerData } from '@/domain'
import {
  listIntermediateSources,
  listSourcesWithKerning,
  toIntermediateLayers,
  withoutSources,
} from '@/font/layerSources'

const source = (id: string, Weight: number, ufoId: string): FontSource => ({
  id,
  name: id,
  location: { Weight },
  ufoId,
})

const makeProject = (...sources: FontSource[]) => ({
  axes: {
    axes: [
      {
        name: 'Weight',
        label: 'Weight',
        tag: 'wght',
        minValue: 100,
        defaultValue: 100,
        maxValue: 700,
      },
    ],
    mappings: [],
  },
  sources: Object.fromEntries(sources.map((item) => [item.id, item])),
})

const LIGHT = source('Light', 100, 'Light.ufo')
const BOLD = source('Bold', 700, 'Bold.ufo')
const MIDDLE = source('mid · {400}', 400, 'Light.ufo')

const listIds = (...sources: FontSource[]) => {
  const project = makeProject(...sources)
  return {
    masters: Object.keys(
      withoutSources(
        project,
        listIntermediateSources(project).map((item) => item.source)
      ).sources
    ),
    kerned: listSourcesWithKerning(project.sources).map(({ id }) => id),
  }
}

it.each([
  ['a layer between the masters', [LIGHT, BOLD, MIDDLE], ['Light', 'Bold']],
  [
    'a layer that is listed before its master',
    [MIDDLE, LIGHT, BOLD],
    ['Light', 'Bold'],
  ],
])('takes %s for an intermediate layer', (_, sources, expected) => {
  expect(listIds(...sources)).toEqual({ masters: expected, kerned: expected })
})

it('keeps a whole master that is a layer, without kerning of its own', () => {
  expect(listIds(LIGHT, source('Bold · bold', 700, 'Light.ufo'))).toEqual({
    masters: ['Light', 'Bold · bold'],
    kerned: ['Light'],
  })
})

it('keeps the default master when it is a layer', () => {
  const thin = source('Thin', 50, 'Thin.ufo')
  const light = source('Light · light', 100, 'Thin.ufo')
  expect(listIds(thin, light, BOLD)).toEqual({
    masters: ['Thin', 'Light · light', 'Bold'],
    kerned: ['Thin', 'Bold'],
  })
})

it('keeps masters that name their default layer', () => {
  const ids = ['Light · public.default', 'Light · public.default (2)']
  expect(
    listIds(
      source(ids[0], 100, 'Light.ufo'),
      source(ids[1], 400, 'Regular.ufo'),
      source('Bold · foreground', 700, 'Bold.ufo')
    )
  ).toEqual({
    masters: [...ids, 'Bold · foreground'],
    kerned: [...ids, 'Bold · foreground'],
  })
})

it('gives glyphs an intermediate layer in place of the source', () => {
  const makeLayer = (id: string, type?: GlyphLayerData['type']) =>
    ({ id, name: id, type, associatedMasterId: id }) as GlyphLayerData
  const glyph = {
    id: 'a',
    layers: {
      Light: makeLayer('Light', 'master'),
      [MIDDLE.id]: makeLayer(MIDDLE.id),
    },
  } as unknown as GlyphData
  const intermediates = listIntermediateSources(
    makeProject(LIGHT, BOLD, MIDDLE)
  )
  const convert = (item: GlyphData) => toIntermediateLayers(item, intermediates)
  expect(convert(glyph).layers).toMatchObject({
    Light: { type: 'master', associatedMasterId: 'Light' },
    [MIDDLE.id]: {
      type: 'brace',
      associatedMasterId: 'Light',
      braceLocation: { Weight: 400 },
    },
  })
  const plain = { ...glyph, layers: { Light: glyph.layers!.Light } }
  expect(convert(plain)).toBe(plain)
})
