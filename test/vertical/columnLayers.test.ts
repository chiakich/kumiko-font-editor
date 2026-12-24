import { expect, it } from 'vitest'
import '@/sceneView/layers/grid'
import '@/sceneView/layers/path'
import { VarPackedPath } from '@/font/VarPackedPath'
import { visualizationLayerDefinitions } from '@/sceneView/SceneView'
import type { PositionedGlyph } from '@/sceneView/types'

// A view of 100 units around the second glyph of a column.
const view = { xMin: 250, yMin: -900, xMax: 350, yMax: -800 }
const place = { x: 250, y: -1000 }

const drawnBy = (identifier: string, magnification: number) => {
  const marks: Array<{ x: number; y: number }> = []
  const mark = (x: number, y: number) => {
    marks.push({ x, y })
  }
  const context = {
    beginPath() {},
    stroke() {},
    fill() {},
    setLineDash() {},
    moveTo: mark,
    lineTo: mark,
    arc: mark,
  }
  const canvas = { context, magnification, getViewBox: () => view } as never
  const definition = visualizationLayerDefinitions.find(
    (item) => item.identifier === identifier
  )!
  const glyph = {
    ...place,
    glyph: {
      xAdvance: 500,
      path: VarPackedPath.fromUnpackedContours([
        {
          points: [
            { x: 40, y: 150, type: 'onCurve' },
            { x: 60, y: 170, type: 'onCurve' },
          ],
          isClosed: false,
        },
      ]),
    },
  } as unknown as PositionedGlyph
  definition.draw(
    canvas,
    glyph,
    { ...definition.screenParameters, ...definition.colors },
    { initialClickedPointIndex: 0 },
    canvas
  )
  const range = (axis: 'x' | 'y') => {
    const values = marks.map((point) => point[axis] + place[axis])
    return [Math.min(...values), Math.max(...values)]
  }
  return { x: range('x'), y: range('y') }
}

it.each([
  ['main.upm.grid', 20, 1],
  ['main.major.grid', 5, 10],
  ['main.crosshair', 1, 0],
] as const)('%s covers the view around the glyph', (name, zoom, step) => {
  const { x, y } = drawnBy(name, zoom)
  expect(x[0]).toBeCloseTo(view.xMin)
  expect(y[0]).toBeCloseTo(view.yMin)
  expect(x[1]).toBeGreaterThanOrEqual(view.xMax - step)
  expect(x[1]).toBeLessThanOrEqual(view.xMax)
  expect(y[1]).toBeGreaterThanOrEqual(view.yMax - step)
  expect(y[1]).toBeLessThanOrEqual(view.yMax)
})
