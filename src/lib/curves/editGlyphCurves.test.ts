import { describe, expect, it } from 'vitest'
import type { GlyphData, GlyphLayerData, PathData } from '@/domain'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import {
  editGlyphCurves,
  keepExisting,
  type CurveSelection,
} from '@/lib/curves/editGlyphCurves'
import { curve, makePath, off, on } from '@/lib/curves/testOutlines'

const makeLayer = (
  id: string,
  paths: PathData[],
  type: GlyphLayerData['type'] = 'master'
): GlyphLayerData => ({
  id,
  name: id,
  type,
  associatedMasterId: id,
  paths,
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 400, lsb: 0, rsb: 0 },
})

const makeGlyph = (...layers: GlyphLayerData[]): GlyphData => ({
  id: 'A',
  name: 'A',
  layerOrder: layers.map(({ id }) => id),
  layers: Object.fromEntries(layers.map((layer) => [layer.id, layer])),
})

const arch = (height: number, pathId = 'p') =>
  makePath(
    [on(0, 0), off(0, height), off(300, height), curve(300, 0)],
    true,
    pathId
  )

const select = (path: PathData, ...indices: number[]): CurveSelection => ({
  nodeIds: indices.map((index) => `${path.id}:${path.nodes[index]!.id}`),
  segment: null,
})

describe('editGlyphCurves', () => {
  it('changes the masters that fit and leaves backups and others', () => {
    const light = makeLayer('light', [arch(200)])
    const bold = makeLayer('bold', [arch(260)])
    const odd = makeLayer('odd', [makePath([on(0, 0), on(9, 9), on(0, 9)])])
    const backup = makeLayer('old', [arch(200)], 'backup')
    const glyph = makeGlyph(light, bold, odd, backup)
    const edit = editGlyphCurves(glyph, light, 'extremes')!
    expect(edit).toMatchObject({ changed: 1, otherLayers: 1 })
    expect(Object.keys(edit.paths)).toEqual(['light', 'bold'])
    expect(
      haveCompatiblePaths(
        { ...light, paths: edit.paths.light! },
        { ...bold, paths: edit.paths.bold! }
      )
    ).toBe(true)
  })

  it('changes a backup on its own', () => {
    const backup = makeLayer('old', [arch(200)], 'backup')
    const glyph = makeGlyph(makeLayer('light', [arch(200)]), backup)
    const edit = editGlyphCurves(glyph, backup, 'extremes')!
    expect(Object.keys(edit.paths)).toEqual(['old'])
  })

  it('balances the open layer only', () => {
    const skewed = () => [
      makePath([on(0, 0), off(0, 150), off(150, 200), curve(200, 200)]),
    ]
    const light = makeLayer('light', skewed())
    const glyph = makeGlyph(light, makeLayer('bold', skewed()))
    const edit = editGlyphCurves(glyph, light, 'balance')!
    expect(edit).toMatchObject({ changed: 1, otherLayers: 0 })
    expect(Object.keys(edit.paths)).toEqual(['light'])
  })

  it('works on the selected contours or curves only', () => {
    const first = arch(200, 'p')
    const second = makePath(
      [
        curve(0, 0),
        off(0, 200),
        off(300, 200),
        curve(300, 0),
        off(300, -200),
        off(0, -200),
      ],
      true,
      'q'
    )
    const layer = makeLayer('light', [first, second])
    const glyph = makeGlyph(layer)
    const count = (selection: CurveSelection) =>
      editGlyphCurves(glyph, layer, 'extremes', selection)?.changed
    expect(count({ nodeIds: [], segment: null })).toBe(3)
    expect(count(select(first, 0))).toBe(1)
    expect(count(select(second, 1))).toBe(1)
    expect(count(select(second, 0))).toBe(2)
    // The canvas gives the first handle for the end of a curve.
    const [start, handle] = second.nodes
    const segment = {
      pathId: 'q',
      startNodeId: start!.id,
      endNodeId: handle!.id,
    }
    expect(count({ nodeIds: [], segment })).toBe(1)
  })

  it('returns null when there is nothing to do', () => {
    const layer = makeLayer('light', [
      makePath([on(0, 0), on(100, 0), on(0, 100)]),
    ])
    const glyph = makeGlyph(layer)
    for (const command of ['extremes', 'clean', 'balance'] as const) {
      expect(editGlyphCurves(glyph, layer, command)).toBeNull()
    }
  })

  it('cleans only what is selected', () => {
    const path = makePath(
      [on(0, 0), on(50, 0), on(100, 0), on(100, 50), on(100, 100)],
      true,
      'p'
    )
    const layer = makeLayer('light', [path])
    const edit = editGlyphCurves(
      makeGlyph(layer),
      layer,
      'clean',
      select(path, 1)
    )!
    expect(edit.removed).toBe(1)
    expect(edit.paths.light![0]!.nodes.map(({ id }) => id)).toEqual(
      [0, 2, 3, 4].map((index) => path.nodes[index]!.id)
    )
  })

  it('takes a selection of points that are gone for none', () => {
    const layer = makeLayer('light', [arch(200)])
    const gone = {
      nodeIds: ['p:gone', 'other:gone'],
      segment: { pathId: 'p', startNodeId: 'gone', endNodeId: 'gone' },
    }
    expect(keepExisting(gone, layer.paths)).toEqual({
      nodeIds: [],
      segment: null,
    })
    expect(
      editGlyphCurves(makeGlyph(layer), layer, 'extremes', gone)
    ).toMatchObject({ changed: 1 })
  })

  it('keeps masters alike when a reversed path is balanced', () => {
    const skewed = () => [
      makePath([curve(200, 200), off(150, 200), off(0, 150), on(0, 0)]),
    ]
    const light = makeLayer('light', skewed())
    const bold = makeLayer('bold', skewed())
    const edit = editGlyphCurves(makeGlyph(light, bold), light, 'balance')!
    expect(
      haveCompatiblePaths({ ...light, paths: edit.paths.light! }, bold)
    ).toBe(true)
  })
})
