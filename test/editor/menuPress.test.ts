// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { unlockAll } from '@/features/editor/locks/contourLocks'
import {
  findPath,
  loadGlyph,
  makeBox,
  makeMaster,
  openCanvas,
  selectedPaths,
  selectPaths,
  store,
} from './shapeCanvas'

vi.mock('@/lib/pathBooleanOperations', () => ({
  buildBooleanOperationPaths: vi.fn(),
  withWholeShapes: (_paths: unknown, pathIds: string[]) => new Set(pathIds),
}))

let canvas: ReturnType<typeof openCanvas>
beforeEach(() => {
  loadGlyph([
    makeMaster('light', [
      makeBox('left', [100, 100, 200, 700]),
      makeBox('right', [400, 100, 900, 600]),
    ]),
  ])
  canvas = openCanvas()
})
afterEach(() => {
  canvas.close()
  unlockAll('A')
})

const holdFinger = async (at: [number, number]) => {
  await canvas.send('pointerdown', at, { type: 'touch' })
  // A finger is held back for a moment, as a second one can follow.
  await new Promise((resolve) => setTimeout(resolve, 100))
  canvas.controller.endPress()
  await canvas.send('pointerup', at, { type: 'touch' })
}
const pressWithCtrl = async (at: [number, number]) => {
  await canvas.send('pointerdown', at, { ctrl: true })
  await canvas.send('contextmenu', at, { ctrl: true })
  await canvas.send('pointerup', at, { ctrl: true })
}
const WAYS = [
  ['a finger', holdFinger],
  ['Ctrl on a Mac', pressWithCtrl],
] as const

it.each(WAYS)(
  'keeps the selection under a menu opened by %s',
  async (_, open) => {
    const PLACES: Array<[number, number]> = [
      // In the middle, on an edge, on a corner and on a resize handle.
      [150, 300],
      [100, 300],
      [200, 700],
      [150, 100],
    ]
    selectPaths('left', 'right')
    const all = store().selectedNodeIds
    for (const place of PLACES) {
      await open(place)
      expect(store().selectedNodeIds).toEqual(all)
    }
    const [first] = findPath('left').nodes
    store().setSelectedNodeIds([`left:${first!.id}`])
    await open([100, 100])
    expect(store().selectedNodeIds).toEqual([`left:${first!.id}`])
  }
)

it('still selects what is under a menu outside of the selection', async () => {
  selectPaths('left')
  await holdFinger([900, 350])
  expect(selectedPaths()).toEqual(['right'])
  selectPaths('left')
  await holdFinger([300, 800])
  expect(selectedPaths()).toEqual([])
  selectPaths('left')
  await pressWithCtrl([900, 350])
  expect(selectedPaths()).toEqual(['left', 'right'])
})

it('still takes a click for a click', async () => {
  selectPaths('left')
  await canvas.click(150, 300)
  expect(selectedPaths()).toEqual([])
})
