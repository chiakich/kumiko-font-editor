import { expect, it } from 'vitest'
import type { GlyphLayerData, PathNode } from '@/domain'
import { getLayerExtent } from '@/font/inkExtent'
import { makeGlyph } from './verticalTestFont'

const on = (
  x: number,
  y: number,
  segmentType: 'line' | 'cubic' | 'quadratic' = 'line'
): PathNode => ({ id: `${x},${y}`, x, y, kind: 'oncurve', segmentType })
const off = (x: number, y: number): PathNode => ({
  id: `${x},${y}`,
  x,
  y,
  kind: 'offcurve',
})
const layerOf = (nodes: PathNode[], closed = true): GlyphLayerData => ({
  ...makeGlyph('g', null).layers!.m,
  paths: [{ id: 'p', closed, nodes }],
})
const extentOf = (layer: GlyphLayerData) => getLayerExtent(layer, () => null)

it('follows curves, not their handles', () => {
  expect(
    extentOf(
      layerOf([on(0, 0), off(0, 400), off(300, 400), on(300, 0, 'cubic')])
    )
  ).toEqual({ yMin: 0, yMax: 300 })
  expect(
    extentOf(layerOf([on(0, 0), off(150, -400), on(300, 0, 'quadratic')]))
  ).toEqual({ yMin: -200, yMax: 0 })
  expect(
    extentOf(
      layerOf(
        [on(0, 0), off(0, 400), off(300, 400), on(300, 0, 'cubic')],
        false
      )
    )
  ).toEqual({ yMin: 0, yMax: 300 })
})

it('goes through nested and turned components, but not in circles', () => {
  const layers: Record<string, GlyphLayerData> = {
    base: layerOf([on(0, 0), on(100, 0), on(100, 700), on(0, 700)]),
    middle: makeGlyph('middle', null).layers!.m,
    top: makeGlyph('top', null).layers!.m,
  }
  const ref = (glyphId: string, y: number, scaleY: number) => ({
    id: glyphId,
    glyphId,
    x: 0,
    y,
    scaleX: 1,
    scaleY,
    rotation: 0,
  })
  layers.middle.componentRefs = [ref('base', 50, -1), ref('top', 9999, 1)]
  layers.top.componentRefs = [ref('middle', 0, 0.5)]
  expect(
    getLayerExtent(layers.top, (id) => layers[id], undefined, ['top'])
  ).toEqual({ yMin: -325, yMax: 25 })
})

it('has nothing to tell of a blank glyph', () => {
  expect(extentOf(makeGlyph('space', null).layers!.m)).toBeNull()
})
