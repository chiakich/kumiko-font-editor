// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { buildPositionedGlyphs } from '@/features/editor/canvas/workspace/layout/positionedGlyphs'
import { useColumnViewport } from '@/features/editor/vertical/useColumn'
import { CanvasController } from '@/sceneView/CanvasController'
import { makeFont, makeGlyph } from './verticalTestFont'

vi.stubGlobal(
  'Path2D',
  class {
    addPath() {}
    moveTo() {}
    lineTo() {}
    closePath() {}
  }
)
vi.spyOn(CanvasController.prototype, 'draw').mockReturnValue(undefined)
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never)
const FONT = makeFont([
  makeGlyph('A', [100, -60, 900, 700]),
  makeGlyph('narrow', [100, 0, 300, 700], { width: 400 }),
])
let controller: CanvasController

beforeEach(() => {
  const parent = document.body.appendChild(document.createElement('div'))
  parent.getBoundingClientRect = () => ({ width: 1000, height: 800 }) as DOMRect
  const canvas = parent.appendChild(document.createElement('canvas'))
  controller = new CanvasController(canvas)
})
afterEach(() => {
  controller.destroy()
  document.body.replaceChildren()
})

interface Line {
  ids: string[]
  at: number
  isInColumn: boolean
  fontData?: typeof FONT
}
const lay = ({ ids, at, isInColumn, fontData = FONT }: Line) =>
  buildPositionedGlyphs({
    activeToolId: 'pointer',
    editLocation: {},
    editorActiveGlyphIndex: at,
    editorGlyphIds: ids,
    fontData,
    selectedLayerId: null,
    layerGeometryCache: new Map(),
    isInColumn,
  })
const open = (line: Line) =>
  renderHook(
    (props: Line) => {
      const positionedGlyphs = lay(props)
      useColumnViewport({
        fontData: props.fontData ?? FONT,
        canvasControllerRef: { current: controller },
        isInColumn: props.isInColumn,
        activeIndex: props.at,
        activeGlyphId: props.ids[props.at],
        cursorIndex: null,
        positionedGlyph: positionedGlyphs[props.at],
        positionedGlyphs,
      })
    },
    { initialProps: line }
  )
// On the screen, from the upper left corner.
const boxOf = (line: Line) => {
  const { x, y, glyph } = lay(line)[line.at]
  const { zoom, pan } = controller.viewport
  const toX = (value: number) => 500 + pan.x + (x + value) * zoom
  const toY = (value: number) => 400 + pan.y - (y + value) * zoom
  return {
    left: toX(0),
    right: toX(glyph.xAdvance),
    top: toY(880),
    bottom: toY(-120),
  }
}
const expectInView = (line: Line) => {
  const { left, right, top, bottom } = boxOf(line)
  expect(left).toBeGreaterThanOrEqual(-0.01)
  expect(right).toBeLessThanOrEqual(1000.01)
  expect(top).toBeGreaterThanOrEqual(63.99)
  expect(bottom).toBeLessThanOrEqual(670.01)
}

const TEN = Array.from({ length: 10 }, () => 'A')

it.each([
  ['the last of ten', TEN, 9, 0.11, { x: 0, y: 0 }],
  ['the first of ten', TEN, 0, 0.11, { x: -3000, y: 900 }],
  ['a single one', ['A'], 0, 0.11, { x: 700, y: 0 }],
  ['a narrow one', ['A', 'narrow', 'A'], 1, 0.3, { x: 900, y: -700 }],
])('brings %s into view, turned either way', (_, ids, at, zoom, pan) => {
  const line = { ids, at, isInColumn: false }
  const column = { ...line, isInColumn: true }
  const { rerender } = open(line)
  controller.setViewport({ zoom, pan })
  rerender(column)
  expectInView(column)

  controller.setViewport({ zoom, pan: { x: pan.x, y: pan.y - 3000 } })
  rerender(line)
  expectInView(line)
})

it('leaves a glyph where it is while it is in view', () => {
  const line = { ids: TEN, at: 3, isInColumn: false }
  const column = { ...line, isInColumn: true }
  const { rerender } = open(line)
  controller.setViewport({ zoom: 0.15, pan: { x: -300, y: 40 } })
  const before = boxOf(line)
  rerender(column)
  expect(boxOf(column).left).toBeCloseTo(before.left)
  expect(boxOf(column).top).toBeCloseTo(before.top)
  rerender(line)
  expect(boxOf(line).left).toBeCloseTo(before.left)
  expect(boxOf(line).top).toBeCloseTo(before.top)
})

it('turns back to the view it was turned from', () => {
  const line = { ids: TEN, at: 3, isInColumn: false }
  const column = { ...line, isInColumn: true }
  const { rerender } = open(line)
  const view = { zoom: 0.5, pan: { x: -1600, y: 120 } }
  controller.setViewport(view)
  rerender(column)
  expect(controller.viewport.zoom).toBeLessThan(view.zoom)
  rerender(line)
  expect(controller.viewport).toEqual(view)

  // Not over a view that was moved since.
  rerender(column)
  controller.panBy(5, 0)
  rerender(line)
  expect(controller.viewport.zoom).toBeLessThan(view.zoom)
})

it('leaves a character that is clear of the toolbar', () => {
  const line = { ids: ['A'], at: 0, isInColumn: false }
  const { rerender } = open(line)
  // Down to 40 px above the toolbar.
  controller.setViewport({ zoom: 0.5, pan: { x: -250, y: 224 } })
  const before = boxOf(line)
  expect(before.bottom).toBeCloseTo(684)
  const column = { ...line, isInColumn: true }
  rerender(column)
  expect(boxOf(column).top).toBeCloseTo(before.top)
})

it('stays at the glyph whose cell is changed', () => {
  const line = { ids: TEN, at: 2, isInColumn: true }
  const { rerender } = open(line)
  controller.setViewport({ zoom: 0.2, pan: { x: 0, y: -400 } })
  const before = boxOf(line)
  const raised = {
    ...line,
    fontData: makeFont([
      makeGlyph('A', [100, -60, 900, 700], {
        vertical: { origin: 800, height: 1200 },
      }),
    ]),
  }
  rerender(raised)
  expect(lay(raised)[2].y).not.toBe(lay(line)[2].y)
  expect(boxOf(raised).top).toBeCloseTo(before.top)
  expect(boxOf(raised).left).toBeCloseTo(before.left)
})
