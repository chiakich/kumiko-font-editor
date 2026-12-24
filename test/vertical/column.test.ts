import { expect, it, vi } from 'vitest'
import type { FontData } from '@/domain'
import {
  buildPositionedGlyphs,
  getGlyphFrameAtPoint,
} from '@/features/editor/canvas/workspace/layout/positionedGlyphs'
import { getColumnCursorY } from '@/features/editor/vertical/column'
import { buildExportSfntBuffer } from '@/lib/fontFormats/fontBinaryFormat'
import { findVerticalAlternate } from '@/lib/openTypeFeatures/verticalAlternates'
import { shapeTextWithHarfBuzz } from '@/lib/openTypeFeatures/shapeTextWithHarfBuzz'
import { getShownBearings } from '@/sceneView/cellBearings'
import { makeFont, makeGlyph, vertRule } from './verticalTestFont'

vi.stubGlobal(
  'Path2D',
  class {
    addPath() {}
  }
)
vi.stubGlobal('DOMMatrix', class {})

const lay = (
  fontData: FontData,
  ids: string[],
  extra: Partial<Parameters<typeof buildPositionedGlyphs>[0]> = {}
) =>
  buildPositionedGlyphs({
    activeToolId: 'pointer',
    editLocation: {},
    editorActiveGlyphIndex: 0,
    editorGlyphIds: ids,
    fontData,
    selectedLayerId: null,
    layerGeometryCache: new Map(),
    isInColumn: true,
    ...extra,
  })
const placesOf = (glyphs: ReturnType<typeof lay>) =>
  glyphs.map(({ x, y }) => [x, y])

const GLYPHS = [
  makeGlyph('ri', [200, -80, 800, 780], { character: '日' }),
  makeGlyph('half', [100, 300, 400, 500], {
    character: '1',
    width: 500,
    vertical: { height: 500, origin: 700 },
  }),
  makeGlyph('ufo', [100, 300, 900, 500], { character: '二', ufoOrigin: 650 }),
]

it('sets a column as a text engine sets the exported font', async () => {
  const fontData = makeFont(GLYPHS)
  const { glyphs } = await shapeTextWithHarfBuzz(
    buildExportSfntBuffer({ fontData, glyphs: GLYPHS }),
    '日1二日',
    { direction: 'ttb' }
  )
  let pen = 880
  const expected = glyphs.map(({ xOffset, yOffset, yAdvance }) => {
    const place = [500 + xOffset, pen + yOffset]
    pen += yAdvance
    return place
  })
  const column = lay(fontData, ['ri', 'half', 'ufo', 'ri'])
  expect(placesOf(column)).toEqual(expected)
  expect(placesOf(column)).toEqual([
    [0, 0],
    [250, -820],
    [0, -1270],
    [0, -2500],
  ])
})

it('leaves a horizontal line as it was', () => {
  const line = lay(makeFont(GLYPHS), ['ri', 'half'], { isInColumn: false })
  expect(placesOf(line)).toEqual([
    [0, 0],
    [1000, 0],
  ])
  expect(line.some((glyph) => 'vertical' in glyph)).toBe(false)
})

it('kerns with the vertical pairs only, a positive value apart', () => {
  const pair = (value: number) => [
    {
      id: 'k',
      left: { kind: 'glyph' as const, glyph: 'ri' },
      right: { kind: 'glyph' as const, glyph: 'half' },
      value,
    },
  ]
  const fontData = makeFont(GLYPHS, {
    kerningPairs: pair(-300),
    verticalKerningPairs: pair(40),
  })
  expect(lay(fontData, ['ri', 'half'])[1].y).toBe(-860)
  expect(lay(fontData, ['ri', 'half'], { isInColumn: false })[1].x).toBe(700)
})

it('finds the glyph and the text cursor in a column', () => {
  const fontData = makeFont(GLYPHS)
  const column = lay(fontData, ['ri', 'half', 'ufo'])
  // Beside the narrow glyph, but inside of the column.
  expect(
    getGlyphFrameAtPoint({ x: 30, y: -300 }, column, fontData)
  ).toMatchObject({ glyphId: 'half', glyphIndex: 1, yMax: -120, yMin: -620 })
  expect(getGlyphFrameAtPoint({ x: -30, y: -300 }, column, fontData)).toBeNull()
  expect([0, 1, 2, 3].map((at) => getColumnCursorY(column, at))).toEqual([
    880, -120, -620, -1620,
  ])
})

const COMMA = [
  makeGlyph('comma', [50, -100, 350, 200], { character: '、' }),
  makeGlyph('comma.vert', [600, 500, 950, 800]),
]

it('shows the vertical form of all glyphs but the one being edited', () => {
  const fontData = makeFont(COMMA)
  const shown = (extra = {}) =>
    lay(fontData, ['comma', 'comma'], extra).map(({ glyphId }) => glyphId)
  expect(shown()).toEqual(['comma', 'comma.vert'])
  expect(shown({ activeToolId: 'text' })).toEqual(['comma.vert', 'comma.vert'])
  expect(shown({ isInColumn: false })).toEqual(['comma', 'comma'])
})

it('takes the vertical form from the feature first', () => {
  const glyphs = [...COMMA, makeGlyph('other', [0, 0, 10, 10])]
  const find = (rules: FontData['openTypeFeatures']) =>
    findVerticalAlternate(
      makeFont(glyphs, { openTypeFeatures: rules }),
      'comma'
    )
  expect(find(vertRule('comma', 'other'))).toBe('other')
  expect(find(vertRule('comma', 'missing'))).toBeNull()
  expect(find(vertRule('comma', 'other', false))).toBeNull()
  expect(find(undefined)).toBe('comma.vert')
})

it('measures the room above and below, with components', () => {
  const composed = makeGlyph('composed', [200, 0, 800, 300])
  composed.layers!.m.componentRefs = [
    {
      id: 'c',
      glyphId: 'ri',
      x: 0,
      y: 100,
      scaleX: 1,
      scaleY: 0.5,
      rotation: 0,
    },
  ]
  const fontData = makeFont([...GLYPHS, composed])
  const [glyph, neighbour] = lay(fontData, ['composed', 'ri'])
  // The component reaches from 60 to 490.
  expect(getShownBearings(glyph)).toEqual({ top: 390, bottom: 120 })
  expect(getShownBearings(neighbour)).toEqual({ top: 100, bottom: 40 })
})

it('takes the metrics of the master that is shown', () => {
  const glyph = makeGlyph('A', [100, 0, 900, 700], { masters: ['L', 'B'] })
  glyph.layers!.B.verticalMetrics = { height: 1200, origin: 900 }
  const fontData = makeFont([glyph], {
    axes: {
      axes: [
        {
          name: 'Weight',
          label: 'Weight',
          tag: 'wght',
          minValue: 0,
          defaultValue: 0,
          maxValue: 100,
        },
      ],
      mappings: [],
    },
    sources: {
      L: { id: 'L', name: 'L', location: { Weight: 0 } },
      B: { id: 'B', name: 'B', location: { Weight: 100 } },
    },
  })
  const heightAt = (Weight: number, activeMasterId: string | null) =>
    lay(fontData, ['A', 'A'], {
      editLocation: { Weight },
      activeMasterId,
    }).map(({ vertical, isEditing }) => [vertical?.height, isEditing])
  expect(heightAt(0, 'L')).toEqual([
    [1000, true],
    [1000, false],
  ])
  expect(heightAt(100, 'B')[1]).toEqual([1200, false])
  expect(heightAt(50, null).map(([, isEditing]) => isEditing)).toEqual([
    false,
    false,
  ])
})
