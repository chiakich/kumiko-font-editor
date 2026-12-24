// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { unlockAll } from '@/features/editor/locks/contourLocks'
import {
  takeTouched,
  useCanTakeTouched,
} from '@/features/editor/wholeShapes/touchedMarquee'
import { useStore } from '@/store'
import {
  findPath,
  loadGlyph,
  lockPaths,
  makeBox,
  makeMaster,
  openCanvas,
  pathsOf,
  pointsOf,
  selectedPaths,
  selectPaths,
  steps,
  store,
} from './shapeCanvas'

const SHAPES = [
  makeBox('left', [100, 100, 200, 700]),
  makeBox('outer', [400, 100, 900, 600]),
  makeBox('hole', [500, 200, 800, 500], true),
]
// Across the middle, where no point is.
const ACROSS: Array<[number, number]> = [
  [50, 340],
  [100, 350],
  [450, 360],
]

let canvas: ReturnType<typeof openCanvas>
beforeEach(() => {
  loadGlyph([makeMaster('light', SHAPES)])
  canvas = openCanvas()
})
afterEach(() => {
  canvas.close()
  unlockAll('A')
})
const wholeCount = (...ids: string[]) =>
  ids.reduce((sum, id) => sum + findPath(id).nodes.length, 0)

describe('a marquee with Alt', () => {
  it('takes all of every contour that it touches', async () => {
    await canvas.drag(ACROSS)
    expect(store().selectedNodeIds).toEqual([])
    await canvas.drag(ACROSS, { alt: true })
    expect(selectedPaths()).toEqual(['left', 'outer', 'hole'])
    expect(store().selectedNodeIds).toHaveLength(
      wholeCount('left', 'outer', 'hole')
    )
    expect(steps()).toBe(0)
  })

  it('goes by the keys that are down at the end', async () => {
    await canvas.send('pointerdown', ACROSS[0]!)
    await canvas.send('pointermove', ACROSS[2]!)
    await canvas.key('keydown', { key: 'Alt', altKey: true })
    expect(canvas.controller.selection.size).toBe(
      wholeCount('left', 'outer', 'hole')
    )
    await canvas.key('keyup', { key: 'Alt' })
    expect(canvas.controller.selection.size).toBe(0)
    await canvas.send('pointerup', ACROSS[2]!)
    expect(store().selectedNodeIds).toEqual([])
  })

  it('can start at a point or an edge without moving it', async () => {
    // prettier-ignore
    await canvas.drag([[100, 700], [80, 720], [150, 690]], { alt: true })
    expect(selectedPaths()).toEqual(['left'])
    store().setSelectedNodeIds([])
    // prettier-ignore
    await canvas.drag([[400, 350], [390, 340], [420, 330]], { alt: true })
    expect(selectedPaths()).toEqual(['outer', 'hole'])
    expect(pathsOf()).toEqual(SHAPES)
  })

  it('adds whole contours, and takes them out again', async () => {
    const overLeft: Array<[number, number]> = [
      [50, 340],
      [100, 350],
      [150, 360],
    ]
    selectPaths('outer')
    await canvas.drag(overLeft, { alt: true, shift: true })
    expect(selectedPaths().sort()).toEqual(['left', 'outer'])
    await canvas.drag(overLeft, { alt: true, meta: true })
    expect(selectedPaths()).toEqual(['outer'])
    expect(pointsOf(findPath('left'))).toEqual(pointsOf(SHAPES[0]!))
  })

  it('leaves locked contours out', async () => {
    lockPaths('left', 'hole')
    await canvas.drag(ACROSS, { alt: true })
    expect(selectedPaths()).toEqual(['outer'])
  })

  it('still turns a line into a curve on a click', async () => {
    await canvas.click(100, 400, { alt: true })
    expect(findPath('left').nodes).toHaveLength(6)
  })
})

describe('the offer after a marquee without a mouse', () => {
  const show = () =>
    renderHook(() =>
      useCanTakeTouched(
        useStore((state) => state.fontData?.glyphs['A'] ?? null)
      )
    ).result

  it('takes the contours that were touched', async () => {
    const canTake = show()
    await act(() => canvas.drag(ACROSS, { type: 'touch' }))
    expect(selectedPaths()).toEqual([])
    expect(canTake.current).toBe(true)
    act(takeTouched)
    expect(selectedPaths()).toEqual(['left', 'outer', 'hole'])
    expect(canTake.current).toBe(false)
  })

  it('ends with the next press, and when the selection changes', async () => {
    const canTake = show()
    await act(() => canvas.drag(ACROSS, { type: 'touch' }))
    act(() => store().setSelectedNodeIds([]))
    expect(canTake.current).toBe(false)
    await act(() => canvas.drag(ACROSS, { type: 'touch' }))
    expect(canTake.current).toBe(true)
    await act(() => canvas.click(20, 20, { type: 'touch' }))
    expect(canTake.current).toBe(false)
  })

  it('is not made with a mouse, or when all is selected', async () => {
    const canTake = show()
    await act(() => canvas.drag(ACROSS))
    expect(canTake.current).toBe(false)
    // prettier-ignore
    await act(() => canvas.drag([[60, 60], [100, 350], [240, 740]], { type: 'touch' }))
    expect(selectedPaths()).toEqual(['left'])
    expect(canTake.current).toBe(false)
  })
})
