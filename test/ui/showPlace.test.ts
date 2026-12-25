import { expect, it, vi } from 'vitest'
import { toCanvasPoint } from '@/features/editor/comments/commentPlaces'
import { showPlace } from '@/features/editor/windows/showPlace'

const makeController = (pan: { x: number; y: number }) => {
  const viewport = { zoom: 0.5, pan: { ...pan } }
  return {
    canvasWidth: 1000,
    canvasHeight: 800,
    viewport,
    panBy: vi.fn((x: number, y: number) => {
      viewport.pan.x += x
      viewport.pan.y += y
    }),
  }
}
const size = { width: 1000, height: 800 }
const place = { x: 300, y: 200 }
const origin = { x: 4000, y: 0 }

it('leaves a view alone that was fitted a moment ago', () => {
  const controller = makeController({ x: -2150, y: 100 })
  showPlace(controller as never, place, origin)
  expect(controller.panBy).not.toHaveBeenCalled()
})

it('moves to a place that is out of sight', () => {
  const controller = makeController({ x: 0, y: 0 })
  showPlace(controller as never, place, origin)
  const { x, y } = toCanvasPoint(place, {
    size,
    viewport: controller.viewport,
    origin,
  })
  expect(x).toBeGreaterThan(0)
  expect(x).toBeLessThan(size.width)
  expect(y).toBeGreaterThan(0)
  expect(y).toBeLessThan(size.height)
})
