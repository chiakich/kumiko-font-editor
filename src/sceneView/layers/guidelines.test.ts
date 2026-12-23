import { expect, it } from 'vitest'
import { clipGuideline } from '@/sceneView/layers/guidelines'

const box = { xMin: -100, yMin: -200, xMax: 1100, yMax: 1000 }

it('draws a guide from one edge of the view to the other', () => {
  expect(clipGuideline({ x: 0, y: 380, angle: 0 }, box)).toEqual([
    { x: -100, y: 380 },
    { x: 1100, y: 380 },
  ])
  expect(clipGuideline({ x: 500, y: 0, angle: 270 }, box)).toEqual([
    { x: 500, y: -200 },
    { x: 500, y: 1000 },
  ])
  const [from, to] = clipGuideline({ x: 500, y: 400, angle: 135 }, box)!
  expect(from.x).toBeCloseTo(-100)
  expect(from.y).toBeCloseTo(1000)
  expect(to.x).toBeCloseTo(1100)
  expect(to.y).toBeCloseTo(-200)
})

it('leaves out a guide beside the view', () => {
  expect(clipGuideline({ x: 0, y: 1200, angle: 0 }, box)).toBeNull()
  expect(clipGuideline({ x: 3000, y: 0, angle: 45 }, box)).toBeNull()
})
