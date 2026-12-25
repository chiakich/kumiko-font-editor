// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findTurnKnob } from '@/sceneView/turnKnob'
import { setKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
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
  WEIGHTS,
} from './shapeCanvas'

vi.mock('@/lib/pathBooleanOperations', () => ({
  buildBooleanOperationPaths: vi.fn(),
  withWholeShapes: (_paths: unknown, pathIds: string[]) => new Set(pathIds),
}))

const LIGHT = [
  makeBox('left', [100, 100, 200, 700]),
  makeBox('outer', [400, 100, 900, 600]),
  makeBox('hole', [500, 200, 800, 500], true),
]
const BOLD = [
  makeBox('b0', [100, 100, 300, 700]),
  makeBox('b1', [380, 100, 910, 600]),
  makeBox('b2', [500, 200, 800, 500], true),
]
// The knob of the left bar, and that place a quarter on.
const KNOB: [number, number] = [150, 732]
const QUARTER: [number, number] = [482, 400]
const TURNED = [
  [-150, 450],
  [-150, 350],
  [450, 350],
  [450, 450],
]

let canvas: ReturnType<typeof openCanvas>
beforeEach(() => {
  setKeepsMastersAlike(true)
  loadGlyph([makeMaster('light', LIGHT), makeMaster('bold', BOLD)], WEIGHTS)
  canvas = openCanvas()
})
afterEach(() => {
  canvas.close()
  store().closeProjectState()
})

const knob = () =>
  findTurnKnob(canvas.model, canvas.controller.canvasController)

describe('the knob', () => {
  it('stands above whole contours only', () => {
    expect(knob()).toBeNull()
    selectPaths('left')
    expect(knob()).toMatchObject({ x: 150, y: 732 })
    store().setSelectedNodeIds(store().selectedNodeIds.slice(1))
    expect(knob()).toBeNull()
  })

  it('goes elsewhere when there is no room above', () => {
    loadGlyph([makeMaster('light', [makeBox('high', [300, 300, 700, 890])])])
    selectPaths('high')
    expect(knob()).toMatchObject({ x: 500, y: 268 })
    loadGlyph([makeMaster('light', [makeBox('tall', [300, 20, 700, 980])])])
    selectPaths('tall')
    expect(knob()).toMatchObject({ x: 732, y: 500 })
    loadGlyph([makeMaster('light', [makeBox('all', [0, 0, 1000, 1000])])])
    selectPaths('all')
    expect(knob()).toBeNull()
  })

  it('is not there for who may only look', () => {
    selectPaths('left')
    canvas.model.canEdit = false
    expect(knob()).toBeNull()
  })
})

describe('turning on the canvas', () => {
  beforeEach(() => selectPaths('left'))

  it('turns every master around its own middle, in one undo step', async () => {
    await canvas.drag([KNOB, [300, 700], QUARTER])
    expect(pointsOf(findPath('left'))).toEqual(TURNED)
    expect(pointsOf(pathsOf('bold')[0]!)).toEqual([
      [-100, 500],
      [-100, 300],
      [500, 300],
      [500, 500],
    ])
    expect(pathsOf('light').slice(1)).toEqual(LIGHT.slice(1))
    expect(selectedPaths()).toEqual(['left'])
    expect(steps()).toBe(1)
    expect(store().masterEdit).toMatchObject({ layers: [{ id: 'bold' }] })
    undo()
    expect(pathsOf('light')).toEqual(LIGHT)
    expect(pathsOf('bold')).toEqual(BOLD)
  })

  it('shows the angle, in steps of 15 with Shift', async () => {
    await canvas.send('pointerdown', KNOB)
    await canvas.send('pointermove', [300, 700])
    expect(canvas.model.turning?.label).toBe('26.6°')
    await canvas.key('keydown', { key: 'Shift', shiftKey: true })
    expect(canvas.model.turning?.label).toBe('30°')
    await canvas.key('keyup', { key: 'Shift' })
    expect(canvas.model.turning?.label).toBe('26.6°')
    expect(steps()).toBe(0)
    await canvas.send('pointerup', [300, 700])
    expect(canvas.model.turning).toBeUndefined()
    expect(steps()).toBe(1)
  })

  it('is taken back with Escape', async () => {
    await canvas.send('pointerdown', KNOB)
    await canvas.send('pointermove', [300, 700])
    await canvas.key('keydown', { key: 'Escape' })
    expect(canvas.model.turning).toBeUndefined()
    expect(canvas.model.glyph!.glyph.path.getPoint!(0)).toMatchObject({
      x: 100,
      y: 100,
    })
    await canvas.send('pointermove', QUARTER)
    expect(canvas.model.turning).toBeUndefined()
    await canvas.send('pointerup', QUARTER)
    expect(pathsOf('light')).toEqual(LIGHT)
    expect(steps()).toBe(0)
    expect(selectedPaths()).toEqual(['left'])
    await canvas.drag([KNOB, [300, 700], QUARTER])
    expect(pointsOf(findPath('left'))).toEqual(TURNED)
  })

  it('counts on from the last turn', async () => {
    await canvas.drag([KNOB, [300, 700], QUARTER])
    expect(knob()).toMatchObject({ x: 150, y: 482 })
    await canvas.send('pointerdown', [150, 482])
    await canvas.send('pointermove', [232, 400])
    expect(canvas.model.turning?.label).toBe('180°')
    await canvas.send('pointermove', [68, 400])
    expect(canvas.model.turning?.label).toBe('0°')
    await canvas.send('pointerup', [68, 400])
    expect(pointsOf(findPath('left'))).toEqual(pointsOf(LIGHT[0]!))
    expect(steps()).toBe(2)
  })

  it('changes nothing by a click or a turn back', async () => {
    await canvas.click(...KNOB)
    await canvas.drag([KNOB, QUARTER, KNOB])
    expect(steps()).toBe(0)
    expect(selectedPaths()).toEqual(['left'])
    expect(canvas.model.glyph!.glyph.path!.getPoint!(0)).toMatchObject({
      x: 100,
      y: 100,
    })
  })

  it('gives up when the glyph changes under the pointer', async () => {
    await canvas.send('pointerdown', KNOB)
    await canvas.send('pointermove', [300, 700])
    store().updateNodePositions('A', [
      {
        pathId: 'outer',
        nodeId: LIGHT[1]!.nodes[0]!.id,
        newPos: { x: 390, y: 100 },
      },
    ])
    await canvas.send('pointermove', QUARTER)
    await canvas.send('pointerup', QUARTER)
    expect(steps()).toBe(1)
    expect(pointsOf(findPath('left'))).toEqual(pointsOf(LIGHT[0]!))
  })

  it('never turns a locked contour', async () => {
    lockPaths('hole')
    selectPaths('outer')
    const { x, y } = knob()!
    await canvas.drag([
      [x, y],
      [x + 300, y - 100],
    ])
    expect(steps()).toBe(1)
    expect(findPath('outer')).not.toEqual(LIGHT[1])
    expect(findPath('hole')).toEqual(LIGHT[2])
  })

  it('leaves other masters when they are not kept alike', async () => {
    setKeepsMastersAlike(false)
    await canvas.drag([KNOB, QUARTER])
    expect(pointsOf(findPath('left'))).toEqual(TURNED)
    expect(pathsOf('bold')).toEqual(BOLD)
  })

  it('is dropped when the browser takes the touch back', async () => {
    await canvas.send('pointerdown', KNOB, { type: 'touch' })
    await canvas.send('pointermove', [300, 700], { type: 'touch' })
    expect(canvas.model.turning?.label).toBe('26.6°')
    await canvas.send('pointercancel', [300, 700], { type: 'touch' })
    expect(canvas.model.turning).toBeUndefined()
    expect(steps()).toBe(0)
    expect(pathsOf('light')).toEqual(LIGHT)
    expect(pathsOf('bold')).toEqual(BOLD)
    expect(canvas.model.glyph!.glyph.path.getPoint!(0)).toMatchObject({
      x: 100,
      y: 100,
    })
    expect(selectedPaths()).toEqual(['left'])
  })

  it('can be caught beside the knob by a finger', async () => {
    const near: [number, number] = [KNOB[0], KNOB[1] + 16]
    expect(await canvas.cursorAt(...KNOB)).toBe('grab')
    expect(await canvas.cursorAt(...near)).not.toBe('grab')
    await canvas.drag([near, QUARTER], { type: 'touch' })
    expect(pointsOf(findPath('left'))).toEqual(TURNED)
  })
})

describe('handles near the knob', () => {
  it('leaves the weight handle of a stroke what is nearer to it', async () => {
    const corners: Array<[number, number]> = [
      [200, 480],
      [200, 650],
      [800, 650],
      [800, 480],
    ]
    const stroke: Stroke = {
      line: corners.map(([x, y]) => ({ x, y, kind: 'oncurve' })),
      weight: { x: 10, y: 10 },
      cut: 'square',
      startWeight: 100,
      endWeight: 100,
      isClockwise: false,
    }
    const path = drawStroke(
      { id: 'path_abcdef', closed: true, nodes: [] },
      stroke,
      'cubic'
    )!
    loadGlyph([makeMaster('light', [path])])
    selectPaths('path_abcdef')
    // The handle is at 670.
    expect(knob()).toMatchObject({ x: 500, y: 687 })
    const read = () => getStroke(findPath('path_abcdef'))!
    const takeBack = async () => {
      undo()
      selectPaths('path_abcdef')
      // Brings the box up to date.
      await canvas.cursorAt(0, 0)
    }
    for (const type of ['mouse', 'touch'] as const) {
      expect(await canvas.cursorAt(500, 678)).toBe('ew-resize')
      expect(await canvas.cursorAt(500, 679)).toBe('grab')
      // prettier-ignore
      await canvas.drag([[500, 678], [500, 700], [500, 703]], { type })
      expect(read().weight.y).toBe(60)
      expect(read().line).toMatchObject(stroke.line)
      await takeBack()
      // prettier-ignore
      await canvas.drag([[500, 679], [600, 679], [700, 565]], { type })
      expect(read().weight.y).toBe(10)
      expect(read().line).not.toMatchObject(stroke.line)
      await takeBack()
    }
  })

  it('leaves a resize handle what is nearer to it', async () => {
    selectPaths('left')
    await canvas.cursorAt(0, 0)
    // prettier-ignore
    await canvas.drag([[150, 714], [150, 740], [150, 814]], { type: 'touch' })
    expect(pointsOf(findPath('left'))).toEqual([
      [100, 100],
      [200, 100],
      [200, 814],
      [100, 814],
    ])
  })
})
