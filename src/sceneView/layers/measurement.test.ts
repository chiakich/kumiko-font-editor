import { expect, it, vi } from 'vitest'
import { visualizationLayerDefinitions } from '@/sceneView/SceneView'
import type { CanvasController } from '@/sceneView/CanvasController'
import { placeNote } from '@/sceneView/layers/measurement'
import type { Measurement, PositionedGlyph, SceneModel } from '@/sceneView'

const canvas = { width: 400, height: 800 }
const place = { x: 200, y: 400 }

it('puts the note where it covers no number of the line', () => {
  const usual = placeNote(place, 100, false, canvas, [])!
  expect(usual).toMatchObject({ x: 216, y: 358 })
  const number = { x: 230, y: 350, width: 30, height: 18 }
  const other = placeNote(place, 100, false, canvas, [number])!
  expect(other).toMatchObject({ x: 84, y: 358 })
  const finger = placeNote(place, 100, true, canvas, [
    { ...number, x: 180, y: 330 },
  ])!
  expect(finger).toMatchObject({ x: 216, y: 318 })
})

it('keeps the note on the canvas, but not without its place', () => {
  const at = (x: number, y: number) =>
    placeNote({ x, y }, 100, true, canvas, [])
  expect(at(5, 20)).toMatchObject({ x: 8, y: 8 })
  expect(at(398, 400)).toMatchObject({ x: 292 })
  for (const [x, y] of [
    [-5, 400],
    [405, 400],
    [200, -5],
    [200, 805],
  ] as const) {
    expect(at(x, y)).toBeNull()
  }
})

it('puts the note where no window or bar covers it', () => {
  const covers = (left: number, bottom: number) => (box: typeof place) =>
    box.x > left || box.y < bottom
  const note = (isAbove: boolean, isCovered: ReturnType<typeof covers>) =>
    placeNote(place, 100, isAbove, canvas, [], isCovered)
  expect(note(false, covers(210, 0))).toMatchObject({ x: 84, y: 358 })
  expect(note(false, covers(210, 380))).toMatchObject({ x: 84, y: 416 })
  // Beside the hand when a bar is above it.
  expect(note(true, covers(300, 340))).toMatchObject({ x: 256, y: 387 })
  // Better behind something than nowhere.
  expect(note(false, () => true)).toMatchObject({ x: 216, y: 358 })
})

it('asks what covers a place only until one is free', () => {
  const isCovered = vi.fn(() => false)
  placeNote(place, 100, false, canvas, [], isCovered)
  expect(isCovered).toHaveBeenCalledTimes(1)
})

it('leaves out a number that would cover another one', () => {
  const written: string[] = []
  const nothing = () => undefined
  const context = {
    ...Object.fromEntries(
      ['save', 'restore', 'translate', 'scale', 'beginPath', 'fill', 'stroke']
        .concat('moveTo', 'lineTo', 'arc', 'roundRect')
        .map((name) => [name, nothing])
    ),
    measureText: () => ({ width: 20 }),
    fillText: (text: string) => written.push(text),
  }
  const { draw, screenParameters, colors } = visualizationLayerDefinitions.find(
    ({ identifier }) => identifier === 'main.measurement'
  )!
  const line = (from: number, to: number, text: string) => ({
    start: { x: from, y: 0 },
    end: { x: to, y: 0 },
    text,
  })
  const measure = vi.fn(
    (): Measurement => ({
      lines: [line(0, 60, '60'), line(60, 70, '10'), line(70, 200, '130')],
      note: null,
    })
  )
  const drawAt = (magnification: number) => {
    written.length = 0
    draw(
      {
        context,
        magnification,
        canvasPoint: ({ x, y }: { x: number; y: number }) => ({
          x: x * magnification,
          y: -y * magnification,
        }),
      } as unknown as CanvasController,
      { x: 0, y: 0 } as PositionedGlyph,
      { ...screenParameters, ...colors },
      { measure } as unknown as SceneModel,
      {} as never
    )
    return [...written]
  }
  expect(drawAt(3)).toEqual(['60', '10', '130'])
  expect(drawAt(0.7)).toEqual(['60', '130'])
})
