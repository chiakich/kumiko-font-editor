import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PathData } from '@/domain'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import { setKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { drawStroke } from '@/lib/strokes/reshapeStroke'
import { getStroke, type StrokeNode } from '@/lib/strokes/stroke'
import {
  glyphA,
  loadGlyph,
  makeBox,
  makeMaster,
  pathsOf,
  pointsOf,
  selectedPaths,
  steps,
  store,
  undo,
  WEIGHTS,
} from '../editor/shapeCanvas'

vi.mock('@/lib/pathBooleanOperations', () => ({
  buildBooleanOperationPaths: vi.fn(),
  withWholeShapes: (_paths: unknown, pathIds: string[]) => new Set(pathIds),
}))

const drawLine = (id: string, line: StrokeNode[], weight: number) =>
  drawStroke(
    { id, closed: true, nodes: [] },
    {
      line,
      weight: { x: weight, y: weight },
      cut: 'square',
      startWeight: 100,
      endWeight: 100,
      isClockwise: false,
    } as Parameters<typeof drawStroke>[1],
    'cubic'
  )!
const drawBar = (id: string, y: number, weight: number) =>
  drawLine(
    id,
    [
      { x: 100, y, kind: 'oncurve' },
      { x: 500, y, kind: 'oncurve' },
    ],
    weight
  )

const LIGHT = [
  makeBox('left', [100, 100, 200, 700]),
  makeBox('right', [400, 100, 900, 600]),
]
const BOLD = [
  makeBox('b0', [90, 100, 220, 700]),
  makeBox('b1', [380, 100, 910, 600]),
]
const load = (light: PathData[], bold: PathData[]) =>
  loadGlyph([makeMaster('light', light), makeMaster('bold', bold)], WEIGHTS)
const layerOf = (id: string) => glyphA().layers![id]!

beforeEach(() => {
  setKeepsMastersAlike(true)
  load(LIGHT, BOLD)
})
afterEach(() => {
  setKeepsMastersAlike(true)
  store().closeProjectState()
})

describe('duplicating contours', () => {
  it('adds the copy of each master to it, in one undo step', () => {
    expect(store().duplicatePaths('A', ['left'], { x: 40, y: -40 })).toBe(1)
    expect(pointsOf(pathsOf('light')[2]!)[0]).toEqual([140, 60])
    expect(pointsOf(pathsOf('bold')[2]!)[0]).toEqual([130, 60])
    expect(pathsOf('bold')[2]!.id).toBe(pathsOf('light')[2]!.id)
    expect(haveCompatiblePaths(layerOf('light'), layerOf('bold'))).toBe(true)
    expect(selectedPaths()).toEqual([pathsOf('light')[2]!.id])
    expect(store().masterEdit).toMatchObject({
      layers: [{ id: 'bold' }],
      missedIds: [],
    })
    expect(steps()).toBe(1)
    undo()
    expect(pathsOf('light')).toEqual(LIGHT)
    expect(pathsOf('bold')).toEqual(BOLD)
  })

  it('takes the other masters back when only this one was meant', () => {
    store().duplicatePaths('A', ['left'], { x: 40, y: -40 })
    store().revertOtherMasters()
    expect(pathsOf('bold')).toEqual(BOLD)
    expect(pathsOf('light')).toHaveLength(3)
  })

  it('changes only the open master when masters are not kept alike', () => {
    setKeepsMastersAlike(false)
    store().duplicatePaths('A', ['left'], { x: 40, y: -40 })
    expect(pathsOf('bold')).toEqual(BOLD)
  })

  it('names masters that no longer fit, and none that never did', () => {
    const swapped = [BOLD[1]!, BOLD[0]!]
    load(LIGHT, swapped)
    store().duplicatePaths('A', ['left'], { x: 40, y: -40 })
    expect(pathsOf('bold')).toEqual(swapped)
    expect(store().masterEdit).toMatchObject({
      layers: [],
      missedIds: ['bold'],
    })
    load(LIGHT, BOLD.slice(0, 1))
    store().duplicatePaths('A', ['left'], { x: 40, y: -40 })
    expect(pathsOf('bold')).toHaveLength(1)
    expect(store().masterEdit?.missedIds).toEqual([])
  })

  it('copies a stroke with the weight that it has in each master', () => {
    load(
      [...LIGHT, drawBar('path_abcdef', 850, 40)],
      [...BOLD, drawBar('path_abcdef', 850, 120)]
    )
    store().duplicatePaths('A', ['path_abcdef'], { x: 0, y: -100 })
    const [light, bold] = ['light', 'bold'].map(
      (id) => getStroke(pathsOf(id)[3]!)!
    )
    expect(light!.weight).toEqual({ x: 40, y: 40 })
    expect(bold!.weight).toEqual({ x: 120, y: 120 })
    expect(bold!.line[0]).toMatchObject({ x: 100, y: 750 })
  })

  it('gives no identifier out twice', () => {
    const [left] = LIGHT
    load(
      [
        {
          ...left!,
          identifier: 'one',
          nodes: left!.nodes.map((node) => ({ ...node, identifier: 'two' })),
        },
      ],
      []
    )
    store().duplicatePaths('A', ['left'], { x: 40, y: -40 })
    const copy = pathsOf('light')[1]!
    expect(copy.identifier).toBeUndefined()
    expect(copy.nodes.every((node) => !node.identifier)).toBe(true)
  })

  it('does nothing without contours', () => {
    expect(store().duplicatePaths('A', ['gone'], { x: 1, y: 1 })).toBe(0)
    expect(steps()).toBe(0)
  })
})

describe('turning contours', () => {
  it('takes the other masters back when only this one was meant', () => {
    expect(store().turnPaths('A', ['left'], 90)).toBe(true)
    expect(pointsOf(pathsOf('bold')[0]!)).not.toEqual(pointsOf(BOLD[0]!))
    store().revertOtherMasters()
    expect(pathsOf('bold')).toEqual(BOLD)
    expect(pointsOf(pathsOf('light')[0]!)[0]).toEqual([-150, 450])
  })

  it('names masters where it cannot tell the contour', () => {
    const swapped = [BOLD[1]!, BOLD[0]!]
    load(LIGHT, swapped)
    store().turnPaths('A', ['left'], 30)
    expect(pathsOf('bold')).toEqual(swapped)
    expect(store().masterEdit).toMatchObject({
      layers: [],
      missedIds: ['bold'],
    })
  })

  it('leaves strokes of all masters with a weight and points alike', () => {
    load(
      [...LIGHT, drawBar('path_abcdef', 850, 40)],
      [...BOLD, drawBar('path_abcdef', 850, 120)]
    )
    store().setSelectedNodeIds(
      pathsOf('light')[2]!.nodes.map(({ id }) => `path_abcdef:${id}`)
    )
    store().turnPaths('A', ['path_abcdef'], 30)
    const [light, bold] = ['light', 'bold'].map((id) => pathsOf(id)[2]!)
    expect(getStroke(light!)!.weight).toEqual({ x: 40, y: 40 })
    expect(getStroke(bold!)!.weight).toEqual({ x: 120, y: 120 })
    expect(getStroke(bold!)!.line[0]).toMatchObject({ x: 127, y: 950 })
    expect(haveCompatiblePaths(layerOf('light'), layerOf('bold'))).toBe(true)
    expect(store().selectedNodeIds).toEqual(
      light!.nodes.map(({ id }) => `path_abcdef:${id}`)
    )
    expect(steps()).toBe(1)
    undo()
    expect(getStroke(pathsOf('bold')[2]!)!.line[0]).toMatchObject({ y: 850 })
  })

  it('gives a curved stroke the points that the bolder one needs', () => {
    const line: StrokeNode[] = [
      { x: 250, y: 750, kind: 'oncurve' },
      { x: 420, y: 900, kind: 'offcurve' },
      { x: 500, y: 600, kind: 'offcurve' },
      { x: 550, y: 420, kind: 'oncurve', smooth: true },
      { x: 600, y: 200, kind: 'offcurve' },
      { x: 680, y: 60, kind: 'offcurve' },
      { x: 820, y: 160, kind: 'oncurve' },
    ]
    const [light, bold] = [40, 120].map((weight) =>
      drawLine('path_abcdef', line, weight)
    )
    expect(light!.nodes).not.toHaveLength(bold!.nodes.length)
    load([...LIGHT, light!], [...BOLD, bold!])
    store().turnPaths('A', ['path_abcdef'], 30)
    expect(haveCompatiblePaths(layerOf('light'), layerOf('bold'))).toBe(true)
    expect(store().masterEdit).toMatchObject({ layers: [{ id: 'bold' }] })
  })

  it('does nothing without contours', () => {
    expect(store().turnPaths('A', ['gone'], 30)).toBe(false)
    expect(steps()).toBe(0)
  })
})
