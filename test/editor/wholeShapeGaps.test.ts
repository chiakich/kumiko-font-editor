// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { usePenInput } from '@/features/editor/tools/penInput'
import {
  findPath,
  loadGlyph,
  makeBox,
  makeMaster,
  openCanvas,
  pathsOf,
  pointsOf,
  selectedPaths,
  selectPaths,
  steps,
  store,
  undo,
} from './shapeCanvas'

// 140 below the middle one, which has a counter, and 260 above it.
const ROWS = [
  makeBox('low', [0, 0, 900, 60]),
  makeBox('middle', [100, 200, 800, 340]),
  makeBox('hole', [200, 240, 700, 300], true),
  makeBox('high', [0, 600, 900, 660]),
]
const IN_INK: [number, number] = [150, 220]

let canvas: ReturnType<typeof openCanvas>
beforeEach(() => {
  loadGlyph([makeMaster('light', ROWS)])
  canvas = openCanvas()
})
afterEach(() => {
  usePenInput.setState({ hasPen: false })
  canvas.close()
  store().closeProjectState()
})

type Press = Parameters<typeof canvas.send>[2]
const up = (by: number): [number, number] => [IN_INK[0], IN_INK[1] + by]
const marks = () =>
  (canvas.model.gapMarks ?? []).map(({ from, to, size }) => [from, to, size])
const pull = async (by: number, press?: Press) => {
  await canvas.send('pointerdown', IN_INK, press)
  await canvas.send('pointermove', up(by), press)
}
const lowest = (id: string) => pointsOf(findPath(id))[0]![1]

describe('equal white around whole contours', () => {
  it('is found and marked from inside the ink, past the counter', async () => {
    selectPaths('middle')
    await pull(55)
    expect(marks()).toEqual([
      [60, 260, 200],
      [400, 600, 200],
    ])
    await canvas.send('pointerup', up(55))
    expect([lowest('middle'), pointsOf(findPath('hole'))[0]![1]]).toEqual([
      260, 360,
    ])
    expect(marks()).toEqual([])
    expect(steps()).toBe(1)
  })

  it('counts the original beside a copy, and only then', async () => {
    loadGlyph([
      makeMaster('light', [
        makeBox('low', [0, 0, 900, 60]),
        makeBox('middle', [100, 200, 800, 260]),
      ]),
    ])
    selectPaths('middle')
    // The white of 140 below the original comes back above it.
    await pull(194, { alt: true })
    expect(marks()).toEqual([
      [60, 200, 140],
      [260, 400, 140],
    ])
    await canvas.key('keyup', { key: 'Alt' })
    expect(marks()).toEqual([])
    await canvas.key('keydown', { key: 'Alt', altKey: true })
    expect(marks()).toHaveLength(2)
    await canvas.send('pointerup', up(194), { alt: true })
    expect(marks()).toEqual([])
    expect(pathsOf()).toHaveLength(3)
    expect(pointsOf(pathsOf()[2]!)[0]).toEqual([100, 400])
  })

  it('leaves no marks when points go away under the pointer', async () => {
    store().duplicatePaths('A', ['high'], { x: 0, y: 300 })
    selectPaths('middle')
    await pull(55)
    expect(marks()).toHaveLength(2)
    undo()
    await canvas.send('pointermove', up(56))
    expect(marks()).toEqual([])
    await canvas.send('pointerup', up(56))
    expect(marks()).toEqual([])
    expect(pathsOf()).toEqual(ROWS)
  })

  it('leaves no marks after a cancelled drag or a turn', async () => {
    selectPaths('middle')
    await pull(55, { type: 'touch' })
    expect(marks()).toHaveLength(2)
    await canvas.send('pointercancel', up(55), { type: 'touch' })
    expect(marks()).toEqual([])
    // The knob over the contour, which is 140 high.
    const y = lowest('middle') + 140 + 32
    await canvas.drag([
      [450, y],
      [510, y],
    ])
    expect(steps()).toBe(2)
    expect(marks()).toEqual([])
  })
})

it('still selects with a finger once a pen was used', async () => {
  usePenInput.setState({ hasPen: true })
  await canvas.drag(
    [
      [-20, 180],
      [400, 400],
      [820, 400],
    ],
    { type: 'touch' }
  )
  expect(selectedPaths()).toEqual(['middle', 'hole'])
  await canvas.drag([IN_INK, up(20)], { type: 'touch' })
  expect(lowest('middle')).toBe(220)
})
