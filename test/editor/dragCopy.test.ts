// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { unlockAll } from '@/features/editor/locks/contourLocks'
import { duplicateSelection } from '@/features/editor/wholeShapes/shapeCommands'
import type { PathData } from '@/domain'
import { drawStroke } from '@/lib/strokes/reshapeStroke'
import { getStroke, type Stroke } from '@/lib/strokes/stroke'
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

const SHAPES = [
  makeBox('left', [100, 100, 200, 700]),
  makeBox('outer', [400, 100, 900, 600]),
  makeBox('hole', [500, 200, 800, 500], true),
]

let canvas: ReturnType<typeof openCanvas>
const open = (paths: PathData[] = SHAPES) => {
  loadGlyph([makeMaster('light', paths)])
  canvas = openCanvas()
}
beforeEach(() => open())
afterEach(() => {
  canvas.close()
  unlockAll('A')
})

const shifted = (path: PathData, dx: number, dy: number) =>
  pointsOf(path).map(([x, y]) => [x + dx, y + dy])

describe('dragging with Alt', () => {
  it('leaves the original and selects the copy, in one undo step', async () => {
    selectPaths('left')
    // prettier-ignore
    await canvas.drag([[150, 400], [170, 410], [187, 417]], { alt: true })
    expect(pathsOf().slice(0, 3)).toEqual(SHAPES)
    const copy = pathsOf()[3]!
    expect(pointsOf(copy)).toEqual(shifted(SHAPES[0]!, 37, 17))
    expect(selectedPaths()).toEqual([copy.id])
    expect(copy.id).not.toBe('left')
    expect(copy.nodes.map(({ id }) => id)).not.toContain(
      SHAPES[0]!.nodes[0]!.id
    )
    expect(steps()).toBe(1)
    undo()
    expect(pathsOf()).toEqual(SHAPES)
    const { path } = canvas.model.glyph!.glyph
    expect(path.getPoint!(0)).toMatchObject({ x: 100, y: 100 })
  })

  it('copies an outline with its counter', async () => {
    selectPaths('outer')
    // prettier-ignore
    await canvas.drag([[450, 350], [470, 320], [487, 317]], { alt: true })
    expect(pathsOf()).toHaveLength(5)
    expect(pointsOf(pathsOf()[4]!)).toEqual(shifted(SHAPES[2]!, 37, -33))
  })

  it('goes by the keys that are down at the end', async () => {
    selectPaths('left')
    // prettier-ignore
    const moveBy = async (...keys: Array<'keydown' | 'keyup'>) => {
      await canvas.send('pointerdown', [150, 400], { alt: keys.length > 1 })
      await canvas.send('pointermove', [187, 417], { alt: keys.length > 1 })
      for (const type of keys) {
        await canvas.key(type, { key: 'Alt', altKey: type === 'keydown' })
      }
      const alt = keys.at(-1) === 'keydown'
      await canvas.send('pointerup', [187, 417], { alt })
    }
    await moveBy('keydown', 'keyup')
    expect(pathsOf()).toHaveLength(3)
    expect(pointsOf(findPath('left'))).toEqual(shifted(SHAPES[0]!, 37, 17))
    undo()
    selectPaths('left')
    await moveBy('keydown')
    expect(pathsOf()).toHaveLength(4)
    expect(pointsOf(findPath('left'))).toEqual(pointsOf(SHAPES[0]!))
  })

  it('puts the original back as soon as Alt is pressed', async () => {
    selectPaths('left')
    const cornerOf = (index: number) =>
      canvas.model.glyph!.glyph.path.getPoint!(index)
    await canvas.send('pointerdown', [150, 400])
    await canvas.send('pointermove', [187, 417])
    expect(cornerOf(0)).toMatchObject({ x: 137, y: 117 })
    await canvas.key('keydown', { key: 'Alt', altKey: true })
    expect(cornerOf(0)).toMatchObject({ x: 100, y: 100 })
    expect(cornerOf(12)).toMatchObject({ x: 137, y: 117 })
    await canvas.key('keyup', { key: 'Alt' })
    expect(cornerOf(0)).toMatchObject({ x: 137, y: 117 })
    expect(canvas.model.glyph!.pointRefs).toHaveLength(12)
    await canvas.send('pointerup', [187, 417])
  })

  it('makes no copy that lies on the original', async () => {
    selectPaths('left')
    // prettier-ignore
    await canvas.drag([[150, 400], [190, 440], [150, 400]], { alt: true })
    expect(pathsOf()).toEqual(SHAPES)
    expect(steps()).toBe(0)
    expect(selectedPaths()).toEqual(['left'])
  })

  it('moves as before when single points are selected too', async () => {
    store().setSelectedNodeIds([
      ...findPath('left').nodes.map(({ id }) => `left:${id}`),
      `outer:${findPath('outer').nodes[0]!.id}`,
    ])
    // prettier-ignore
    await canvas.drag([[150, 400], [170, 410], [187, 417]], { alt: true })
    expect(pathsOf()).toHaveLength(3)
    expect(pointsOf(findPath('left'))).toEqual(shifted(SHAPES[0]!, 37, 17))
  })

  it('still scales from the middle when a box handle is dragged', async () => {
    selectPaths('left')
    // prettier-ignore
    await canvas.drag([[150, 400], [170, 410], [187, 417]], { alt: true })
    selectPaths('left')
    await canvas.cursorAt(0, 0)
    // prettier-ignore
    await canvas.drag([[200, 400], [210, 400], [220, 400]], { alt: true })
    expect(pathsOf()).toHaveLength(4)
    expect(pointsOf(findPath('left'))[0]).toEqual([80, 100])
  })

  it('does not copy a locked counter', async () => {
    lockPaths('hole')
    selectPaths('outer')
    // prettier-ignore
    await canvas.drag([[450, 350], [470, 320], [487, 317]], { alt: true })
    expect(pathsOf()).toHaveLength(4)
  })

  it('leaves the glyph alone when it changes under the pointer', async () => {
    selectPaths('left')
    await canvas.send('pointerdown', [150, 400], { alt: true })
    await canvas.send('pointermove', [187, 417], { alt: true })
    store().duplicatePaths('A', ['outer'], { x: 5, y: 5 })
    const before = pathsOf()
    await canvas.send('pointermove', [197, 427], { alt: true })
    await canvas.send('pointerup', [197, 427], { alt: true })
    expect(pathsOf()).toBe(before)
  })

  it('shows that it would copy', async () => {
    selectPaths('left')
    expect(await canvas.cursorAt(150, 400, { alt: true })).toBe('copy')
    expect(await canvas.cursorAt(150, 400)).toBe('move')
  })
})

const STROKE: Stroke = {
  line: [
    { x: 100, y: 800, kind: 'oncurve' },
    { x: 500, y: 800, kind: 'oncurve' },
  ],
  weight: { x: 60, y: 40 },
  cut: 'square',
  startWeight: 100,
  endWeight: 100,
} as Stroke

it('keeps the centre line of a stroke in the copy', async () => {
  const stroke = drawStroke(
    { id: 'path_abcdef', closed: true, nodes: [] },
    STROKE,
    'cubic'
  )!
  open([...SHAPES, stroke])
  selectPaths('path_abcdef')
  // prettier-ignore
  await canvas.drag([[200, 805], [210, 830], [237, 857]], { alt: true })
  const copy = pathsOf()[4]!
  expect(getStroke(findPath('path_abcdef'))!.line).toMatchObject(STROKE.line)
  expect(getStroke(copy)).toMatchObject({ weight: STROKE.weight })
  expect(getStroke(copy)!.line).toMatchObject([
    { x: 137, y: 852 },
    { x: 537, y: 852 },
  ])
})

it('puts a copy beside the selection', () => {
  selectPaths('outer')
  duplicateSelection('A')
  expect(pathsOf()).toHaveLength(5)
  expect(pointsOf(pathsOf()[3]!)).toEqual(shifted(SHAPES[1]!, 40, -40))
  expect(selectedPaths()).toEqual(
    pathsOf()
      .slice(3)
      .map(({ id }) => id)
  )
  expect(steps()).toBe(1)
  store().setSelectedNodeIds([`left:${findPath('left').nodes[0]!.id}`])
  duplicateSelection('A')
  expect(pathsOf()).toHaveLength(5)
})

it('puts no copy of a locked counter beside the selection', () => {
  lockPaths('hole')
  selectPaths('outer')
  duplicateSelection('A')
  expect(pathsOf().slice(0, 3)).toEqual(SHAPES)
  expect(pathsOf().slice(3).map(pointsOf)).toEqual([
    shifted(SHAPES[1]!, 40, -40),
  ])
})
