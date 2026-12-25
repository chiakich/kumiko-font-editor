// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { buildSelectionBox } from '@/features/editor/strokes/selectionBox'
import { nudgeNodes } from '@/features/editor/shapeKeeping/nudgeNodes'
import {
  curve,
  makePath,
  off,
  on,
  quad,
  measureChange,
} from '@/lib/curves/testOutlines'
import { drawStroke } from '@/lib/strokes/reshapeStroke'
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

// Down to the left, with its end at 3 and 4.
const makeStroke = (id = 'stroke') =>
  makePath(
    [
      on(400, 800),
      off(400, 550),
      off(300, 300),
      curve(100, 100),
      on(130, 50),
      off(360, 270),
      off(470, 540),
      curve(470, 800),
    ],
    true,
    id
  )
const FAR = [1, 6]
const END = [3, 4]

let canvas: ReturnType<typeof openCanvas>
const open = (paths: PathData[] = [makeStroke()]) => {
  loadGlyph(
    [
      makeMaster('light', paths),
      makeMaster(
        'bold',
        paths.map((path) => structuredClone(path))
      ),
    ],
    WEIGHTS
  )
  canvas = openCanvas()
}
const select = (...indices: number[]) => {
  const { id, nodes } = findPath('stroke')
  store().setSelectedNodeIds(
    indices.map((index) => `${id}:${nodes[index]!.id}`)
  )
}
const pointAt = (index: number) => pointsOf(findPath('stroke'))[index]!
const shownAt = (index: number) => {
  const { x, y } = canvas.model.glyph!.glyph.path.getPoint!(index)
  return [x, y]
}
const press = { ctrl: true }

beforeEach(() => open())
afterEach(() => canvas.close())

it('keeps the curves when the end of a stroke is dragged, in one step', async () => {
  select(...END)
  await canvas.drag(
    [
      [100, 100],
      [60, 40],
      [70, 30],
    ],
    press
  )
  expect(pointAt(3)).toEqual([70, 30])
  expect(pointAt(4)).toEqual([100, -20])
  // Longer, in the direction they had.
  expect(pointAt(1)).toEqual([400, expect.closeTo(525, -1)])
  expect(pointAt(6)).toEqual([470, expect.closeTo(515, -1)])
  expect([0, 7].map(pointAt)).toEqual([
    [400, 800],
    [470, 800],
  ])
  expect(pointsOf(pathsOf('bold')[0]!)).toEqual(pointsOf(makeStroke()))
  expect(steps()).toBe(1)
  undo()
  expect(pointsOf(findPath('stroke'))).toEqual(pointsOf(makeStroke()))
})

it('does so when the line that ends the stroke is dragged', async () => {
  await canvas.click(108, 87)
  // Too far off for a double click.
  await canvas.drag([
    [122, 63],
    [82, 13],
  ])
  expect(pointAt(3)[1]).toBeLessThan(60)
  expect(pointAt(1)[0]).toBe(400)
  expect(pointAt(1)[1]).toBeLessThan(540)
})

it('puts no box over an end that is to be dragged', () => {
  const boxOf = (...indices: number[]) =>
    buildSelectionBox(canvas.model, indices)
  expect(boxOf(...END)).toBeUndefined()
  expect(boxOf(0, 3)).toBeDefined()
  expect(boxOf(0, 1, 2, 3, 4, 5, 6, 7)).toBeDefined()
})

it('moves nothing but the selection with Alt', async () => {
  select(...END)
  await canvas.drag(
    [
      [100, 100],
      [60, 40],
    ],
    { ...press, alt: true }
  )
  expect(pointAt(3)).toEqual([60, 40])
  expect(pointAt(2)).toEqual([260, 240])
  expect(FAR.map(pointAt)).toEqual([
    [400, 550],
    [470, 540],
  ])
})

it('leaves the far handle of other nodes alone, except with Alt', async () => {
  select(3)
  const path: Array<[number, number]> = [
    [100, 100],
    [60, 40],
  ]
  await canvas.drag(path, press)
  expect(pointAt(1)).toEqual([400, 550])
  undo()
  select(3)
  await canvas.drag(path, { ...press, alt: true })
  expect(pointAt(3)).toEqual([60, 40])
  expect(pointAt(1)[1]).toBeLessThan(540)
  expect(pointAt(6)).toEqual([470, 540])
})

it('shows what the key held right now does', async () => {
  select(...END)
  await canvas.send('pointerdown', [100, 100], press)
  await canvas.send('pointermove', [60, 40], press)
  const kept = shownAt(1)
  expect(kept[1]).toBeLessThan(540)
  await canvas.key('keydown', { key: 'Alt', altKey: true, ctrlKey: true })
  expect(shownAt(1)).toEqual([400, 550])
  await canvas.key('keyup', { key: 'Alt', ctrlKey: true })
  expect(shownAt(1)).toEqual(kept)
  await canvas.send('pointerup', [60, 40], press)
  expect(pointAt(1)).toEqual(kept)
})

it('ends where one drag ends after many, and back where it began', async () => {
  const dragEnd = async (x: number, y: number) => {
    const from = pointAt(3)
    select(...END)
    await canvas.drag([from, [from[0] + x, from[1] + y]], press)
  }
  await dragEnd(-77, -33)
  const once = pointsOf(findPath('stroke'))
  undo()
  for (let count = 0; count < 11; count += 1) await dragEnd(-7, -3)
  expect(pointsOf(findPath('stroke'))).toEqual(once)
  await dragEnd(77, 33)
  expect(pointsOf(findPath('stroke'))).toEqual(pointsOf(makeStroke()))
})

it('starts anew once the outline was changed in between', async () => {
  select(...END)
  await canvas.drag(
    [
      [100, 100],
      [60, 40],
    ],
    press
  )
  const { id, nodes } = findPath('stroke')
  store().updateNodePositions('A', [
    { pathId: id, nodeId: nodes[1]!.id, newPos: { x: 400, y: 700 } },
  ])
  select(...END)
  await canvas.drag(
    [
      [60, 40],
      [57, 34],
    ],
    press
  )
  expect(pointAt(1)[1]).toBeGreaterThan(690)
})

it('goes on taking an end for one after it was moved', async () => {
  const dot = makePath(
    [
      on(300, 720),
      off(330, 650),
      off(350, 570),
      curve(360, 500),
      on(450, 520),
      off(448, 565),
      off(438, 605),
      curve(420, 640),
    ],
    true,
    'stroke'
  )
  canvas.close()
  open([dot])
  const move = async (y: number) => {
    const from = pointAt(3)
    select(3, 4)
    await canvas.drag([from, [from[0], from[1] + y]], press)
    expect(canvas.model.selectionTransformBounds).toBeUndefined()
  }
  select(3, 4)
  await canvas.send('pointerdown', [360, 500])
  for (const y of [510, 520, 530, 540, 560]) {
    await canvas.send('pointermove', [360, y])
    expect(canvas.model.selectionTransformBounds).toBeUndefined()
  }
  await canvas.key('keydown', { key: 'Escape' })
  await canvas.send('pointerup', [360, 560])
  expect(steps()).toBe(0)
  await move(40)
  const once = pointsOf(findPath('stroke'))
  await move(30)
  await move(-70)
  expect(pointsOf(findPath('stroke'))).toEqual(pointsOf(dot))
  // Undo gets back to an outline in between.
  undo()
  undo()
  expect(pointsOf(findPath('stroke'))).toEqual(once)
  await move(-40)
  expect(pointsOf(findPath('stroke'))).toEqual(pointsOf(dot))
})

it('knows an end again beside points that lie between whole units', async () => {
  const half = makeStroke()
  half.nodes[0] = { ...half.nodes[0]!, x: 400.5 }
  half.nodes[7] = { ...half.nodes[7]!, y: 800.5 }
  canvas.close()
  open([half])
  for (const [x, y] of [
    [60, 40],
    [130, 170],
    [100, 100],
  ] as const) {
    select(...END)
    await canvas.drag([pointAt(3), [x, y]], press)
  }
  expect(pointsOf(findPath('stroke'))).toEqual(pointsOf(half))
})

it('brings an almost straight end back after moves by parts of a unit', () => {
  const round = makePath([
    on(440, 900),
    on(400, 800),
    off(301, 550),
    quad(200, 305),
    off(190, 281),
    quad(215, 270),
    off(240, 259),
    quad(250, 284),
    off(351, 530),
    quad(450, 780),
    on(490, 880),
  ])
  const keyOf = (index: number) => `${round.id}:${round.nodes[index]!.id}`
  const move = (path: PathData, x: number, y: number): PathData => {
    const updates = nudgeNodes({
      layerKey: 'parts',
      paths: [path],
      movedKeys: [2, 3, 4, 5, 6, 7, 8].map(keyOf),
      selectedKeys: [3, 5, 7].map(keyOf),
      by: { x, y },
    })
    const nodes = path.nodes.map((node) => {
      const { newPos } = updates.find(({ nodeId }) => nodeId === node.id) ?? {}
      return newPos
        ? { ...node, x: Math.round(newPos.x), y: Math.round(newPos.y) }
        : node
    })
    return { ...path, nodes }
  }
  const away = move(move(round, -60.3, -29.8), 25.2, 70.1)
  expect(pointsOf(away)).not.toEqual(pointsOf(round))
  expect(pointsOf(move(away, 35.02, -40.03))).toEqual(pointsOf(round))
})

it('moves an end beside locked contours and strokes with a centre line', async () => {
  const live = drawStroke(
    { id: 'live', closed: true, nodes: [] },
    {
      line: [
        { x: 600, y: 700, kind: 'oncurve' },
        { x: 800, y: 300, kind: 'oncurve' },
      ],
      weight: { x: 60, y: 60 },
      cut: 'square',
      startWeight: 100,
      endWeight: 100,
    },
    'cubic'
  )!
  canvas.close()
  open([makeStroke('locked'), live, makeStroke()])
  lockPaths('locked')
  // A marquee around the ends of both.
  await canvas.drag([
    [60, 20],
    [120, 90],
    [170, 130],
  ])
  expect(selectedPaths()).toEqual(['stroke'])
  await canvas.drag(
    [
      [100, 100],
      [60, 40],
    ],
    press
  )
  expect(pointAt(3)).toEqual([60, 40])
  expect(pointAt(1)[1]).toBeLessThan(540)
  expect(pointsOf(findPath('locked'))).toEqual(pointsOf(makeStroke()))
  expect(findPath('live')).toEqual(live)
})

it('keeps a selected far handle where it is put', async () => {
  select(1, ...END)
  await canvas.drag(
    [
      [100, 100],
      [60, 40],
    ],
    press
  )
  expect(pointAt(1)).toEqual([360, 490])
  expect(pointAt(6)).toEqual([470, 540])
})

it('bends no quadratic curve at the end that stays', async () => {
  const stroke = makePath(
    [
      on(400, 800),
      off(400, 620),
      off(380, 400),
      off(260, 220),
      quad(100, 100),
      on(130, 50),
      off(320, 200),
      off(440, 380),
      off(470, 600),
      quad(470, 800),
    ],
    true,
    'stroke'
  )
  canvas.close()
  open([stroke])
  select(4, 5)
  await canvas.drag(
    [
      [100, 100],
      [150, 40],
    ],
    press
  )
  expect(pointAt(1)[0]).toBe(400)
  expect(pointAt(8)[0]).toBe(470)
  expect(pointAt(4)).toEqual([150, 40])
})

it('leaves whole contours and other contours as they are', async () => {
  canvas.close()
  open([makeStroke(), makeBox('box', [600, 100, 700, 200])])
  selectPaths('stroke')
  await canvas.drag(
    [
      [400, 800],
      [420, 810],
    ],
    press
  )
  expect(pointsOf(findPath('stroke'))).toEqual(
    pointsOf(makeStroke()).map(([x, y]) => [x + 20, y + 10])
  )
  expect(pointsOf(findPath('box'))).toEqual(
    pointsOf(makeBox('box', [600, 100, 700, 200]))
  )
})

it('takes a drag back with Escape', async () => {
  const before = pointsOf(findPath('stroke'))
  select(...END)
  await canvas.send('pointerdown', [100, 100], press)
  await canvas.send('pointermove', [60, 40], press)
  await canvas.key('keydown', { key: 'Escape' })
  const shown = before.map((_, index) => shownAt(index))
  expect(shown).toEqual(before)
  await canvas.send('pointermove', [20, 20], press)
  expect(shownAt(3)).toEqual([100, 100])
  await canvas.send('pointerup', [20, 20], press)
  expect(pointsOf(findPath('stroke'))).toEqual(before)
  expect(steps()).toBe(0)
  expect(store().selectedNodeIds).toHaveLength(2)
  // The next one is a drag like any other.
  await canvas.drag(
    [
      [100, 100],
      [60, 40],
    ],
    press
  )
  expect(pointAt(3)).toEqual([60, 40])
})

it('takes back the copy that Alt drags out with Escape', async () => {
  selectPaths('stroke')
  await canvas.send('pointerdown', [400, 800], { alt: true })
  await canvas.send('pointermove', [460, 700], { alt: true })
  expect(canvas.model.glyph!.pointRefs).toHaveLength(16)
  await canvas.key('keydown', { key: 'Escape', altKey: true })
  await canvas.send('pointerup', [460, 700], { alt: true })
  expect(canvas.model.glyph!.pointRefs).toHaveLength(8)
  expect(pathsOf()).toHaveLength(1)
  expect(store().selectedNodeIds).toHaveLength(8)
})

it('moves an end with the arrow keys the same way', () => {
  const stroke = makeStroke()
  const keyOf = (index: number) => `stroke:${stroke.nodes[index]!.id}`
  let paths = [stroke]
  const nudge = (y: number) => {
    const updates = nudgeNodes({
      layerKey: 'A/keys',
      paths,
      movedKeys: [2, 3, 4, 5].map(keyOf),
      selectedKeys: END.map(keyOf),
      by: { x: 0, y },
    })
    const places = new Map(
      updates.map(({ nodeId, newPos }) => [nodeId, newPos])
    )
    paths = [
      {
        ...stroke,
        nodes: paths[0]!.nodes.map((node) => ({
          ...node,
          ...places.get(node.id),
        })),
      },
    ]
  }
  for (let count = 0; count < 40; count += 1) nudge(-1)
  expect(pointsOf(paths[0]!)[3]).toEqual([100, 60])
  expect(pointsOf(paths[0]!)[1]).toEqual([400, expect.closeTo(535, -1)])
  for (let count = 0; count < 4; count += 1) nudge(10)
  expect(measureChange(stroke, paths[0]!)).toBe(0)
})
