// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { unlockAll } from '@/features/editor/locks/contourLocks'
import { makePath, off, on } from '@/lib/curves/testOutlines'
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
  undo,
} from './shapeCanvas'

// 氵 as one bar, and 口 with its counter.
const SHAPES = [
  makeBox('left', [100, 100, 200, 700]),
  makeBox('outer', [400, 100, 900, 600]),
  makeBox('hole', [500, 200, 800, 500], true),
]

let canvas: ReturnType<typeof openCanvas>
const open = (paths = SHAPES, magnification?: number) => {
  loadGlyph([makeMaster('light', paths), makeMaster('bold', paths)])
  canvas = openCanvas(magnification)
}
const cornerOf = (id: string) => pointsOf(findPath(id))[0]

beforeEach(() => open())
afterEach(() => {
  canvas.close()
  unlockAll('A')
})

describe('dragging inside a selected contour', () => {
  it('moves it in one undo step and keeps it selected', async () => {
    selectPaths('left')
    // prettier-ignore
    await canvas.drag([[150, 400], [170, 390], [187, 377]])
    expect(cornerOf('left')).toEqual([137, 77])
    expect(cornerOf('outer')).toEqual([400, 100])
    expect(selectedPaths()).toEqual(['left'])
    expect(steps()).toBe(1)
    expect(pointsOf(pathsOf('bold')[0]!)[0]).toEqual([100, 100])
    undo()
    expect(pathsOf()).toEqual(SHAPES)
  })

  it('takes the counter along, as aligning does', async () => {
    selectPaths('outer')
    // prettier-ignore
    await canvas.drag([[450, 350], [470, 320], [487, 317]])
    expect(cornerOf('outer')).toEqual([437, 67])
    expect(pointsOf(findPath('hole'))).toEqual(
      pointsOf(SHAPES[2]!).map(([x, y]) => [x + 37, y - 33])
    )
  })

  it('takes all that is selected along', async () => {
    selectPaths('left', 'outer', 'hole')
    // prettier-ignore
    await canvas.drag([[150, 400], [150, 420], [153, 437]])
    expect(cornerOf('left')).toEqual([103, 137])
    expect(cornerOf('outer')).toEqual([403, 137])
    expect(cornerOf('hole')).toEqual([503, 537])
  })

  it('starts a marquee in a counter and in contours that are not selected', async () => {
    selectPaths('outer', 'hole')
    // prettier-ignore
    await canvas.drag([[650, 350], [700, 400], [850, 550]])
    expect(steps()).toBe(0)
    expect(selectedPaths()).toEqual(['hole'])
    // prettier-ignore
    await canvas.drag([[150, 400], [50, 300], [20, 50]])
    expect(steps()).toBe(0)
    expect(selectedPaths()).toEqual(['left'])
  })

  it('does not count a contour with a few selected points', async () => {
    store().setSelectedNodeIds(
      findPath('left')
        .nodes.slice(0, 3)
        .map(({ id }) => `left:${id}`)
    )
    // prettier-ignore
    await canvas.drag([[150, 400], [170, 390], [190, 380]])
    expect(steps()).toBe(0)
  })

  it('moves along one axis with Shift', async () => {
    selectPaths('left')
    // prettier-ignore
    await canvas.drag([[150, 400], [160, 440], [163, 477]], { shift: true })
    expect(cornerOf('left')).toEqual([100, 177])
  })

  it('leaves a press with Cmd to the marquee', async () => {
    selectPaths('left')
    // prettier-ignore
    await canvas.drag([[150, 400], [170, 390], [190, 380]], { meta: true })
    expect(steps()).toBe(0)
  })

  it('clears the selection on a click, as before', async () => {
    selectPaths('left')
    await canvas.click(150, 400)
    expect(selectedPaths()).toEqual([])
    expect(steps()).toBe(0)
  })

  it('does not move when the pointer shakes', async () => {
    open(SHAPES, 0.25)
    selectPaths('left')
    // prettier-ignore
    await canvas.drag([[150, 400], [160, 390], [162, 388]])
    expect(steps()).toBe(0)
  })

  it('moves over an edge of another contour', async () => {
    open([...SHAPES, makeBox('across', [0, 420, 1000, 460])])
    selectPaths('left')
    // prettier-ignore
    await canvas.drag([[150, 415], [170, 405], [187, 392]])
    expect(cornerOf('left')).toEqual([137, 77])
    expect(cornerOf('across')).toEqual([0, 420])
  })

  it('leaves locked contours alone', async () => {
    lockPaths('hole')
    selectPaths('outer')
    // prettier-ignore
    await canvas.drag([[650, 350], [660, 340], [670, 330]])
    expect(steps()).toBe(0)
    selectPaths('outer')
    // prettier-ignore
    await canvas.drag([[450, 350], [470, 340], [487, 317]])
    expect(cornerOf('outer')).toEqual([437, 67])
    expect(cornerOf('hole')).toEqual([500, 500])
  })

  it('has no inside for an open path', async () => {
    open([
      makePath(
        [on(100, 100), on(400, 100), on(400, 400), on(100, 400)],
        false,
        'open'
      ),
    ])
    selectPaths('open')
    // prettier-ignore
    await canvas.drag([[250, 250], [270, 240], [290, 230]])
    expect(steps()).toBe(0)
  })

  it('moves the handles of a contour along', async () => {
    open([
      makePath(
        [on(100, 100), off(100, 300), off(400, 300), on(400, 100)],
        true,
        'arch'
      ),
    ])
    const [first, , , last] = findPath('arch').nodes
    store().setSelectedNodeIds([`arch:${first!.id}`, `arch:${last!.id}`])
    // prettier-ignore
    await canvas.drag([[250, 100], [270, 120], [287, 137]])
    expect(pointsOf(findPath('arch'))[1]).toEqual([137, 337])
  })

  it('shows that the selection can be moved', async () => {
    selectPaths('outer')
    expect(await canvas.cursorAt(450, 350)).toBe('move')
    expect(await canvas.cursorAt(650, 350)).not.toBe('move')
    expect(await canvas.cursorAt(150, 400)).not.toBe('move')
  })

  it('can still be moved when it is small', async () => {
    open([makeBox('dot', [100, 100, 130, 130])], 0.6)
    selectPaths('dot')
    // prettier-ignore
    await canvas.drag([[115, 115], [140, 130], [152, 148]])
    expect(pointsOf(findPath('dot'))).toEqual([
      [137, 133],
      [167, 133],
      [167, 163],
      [137, 163],
    ])
  })
})
