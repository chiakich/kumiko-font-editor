// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { GlyphData } from '@/domain'
import { AnchorBehaviorTableRow } from '@/features/editor/rightPanel/behaviors/AnchorBehaviorTableRow'
import { TransformCard } from '@/features/editor/rightPanel/components/TransformCard'
import i18n from '@/i18n'
import { drawStroke } from '@/lib/strokes/reshapeStroke'
import { renderWithProviders } from './renderWithProviders'

afterEach(cleanup)

const nodes = [
  [100.4567, 0],
  [900, 0],
  [900, 700],
].map(([x, y], index) => ({
  id: `n${index}`,
  x,
  y,
  kind: 'oncurve' as const,
  segmentType: 'line' as const,
}))
const GLYPH = {
  id: 'A',
  name: 'A',
  unicodes: [],
  activeLayerId: 'm',
  layers: {
    m: {
      id: 'm',
      name: 'm',
      type: 'master',
      paths: [{ id: 'p', closed: true, nodes }],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width: 1000, lsb: 0, rsb: 0 },
    },
  },
} as GlyphData

const renderCard = () => {
  const onMoveSelection = vi.fn()
  renderWithProviders(
    <TransformCard
      glyph={GLYPH}
      selectedNodeIds={nodes.map(({ id }) => `p:${id}`)}
      onMoveSelection={onMoveSelection}
      onPathOperation={vi.fn()}
      onOutlineOffset={vi.fn()}
    />
  )
  return onMoveSelection
}

it('moves nodes with decimals only when a value was typed', () => {
  const onMoveSelection = renderCard()
  const x = screen.getByRole('textbox', { name: 'X' })
  expect(x).toHaveDisplayValue(/^100/)
  fireEvent.focus(x)
  fireEvent.blur(x)
  expect(onMoveSelection).not.toHaveBeenCalled()

  fireEvent.focus(x)
  fireEvent.change(x, { target: { value: '200' } })
  fireEvent.blur(x)
  expect(onMoveSelection).toHaveBeenCalledOnce()
})

it('takes the handles beside the selected points along', () => {
  const layer = GLYPH.layers!['m']!
  const at = (id: string, x: number, y: number, isHandle = false) =>
    isHandle
      ? { id, x, y, kind: 'offcurve' as const }
      : { id, x, y, kind: 'oncurve' as const, segmentType: 'cubic' as const }
  const path = {
    id: 'q',
    closed: true,
    nodes: [
      at('far', 400, 800),
      at('h1', 400, 550, true),
      at('h2', 300, 300, true),
      at('a', 100, 100),
      at('b', 130, 50),
      at('h3', 360, 270, true),
      at('h4', 470, 540, true),
      at('top', 470, 800),
    ],
  }
  const onMoveSelection = vi.fn()
  const show = (...ids: string[]) =>
    renderWithProviders(
      <TransformCard
        glyph={{ ...GLYPH, layers: { m: { ...layer, paths: [path] } } }}
        selectedNodeIds={ids.map((id) => `q:${id}`)}
        onMoveSelection={onMoveSelection}
        onPathOperation={vi.fn()}
        onOutlineOffset={vi.fn()}
      />
    )
  const type = (name: string, value: string) => {
    const field = screen.getByRole('textbox', { name })
    fireEvent.focus(field)
    fireEvent.change(field, { target: { value } })
    fireEvent.blur(field)
    const updates = onMoveSelection.mock.lastCall![0] as Array<{
      nodeId: string
      newPos: { x: number; y: number }
    }>
    return Object.fromEntries(
      updates.map(({ nodeId, newPos }) => [nodeId, [newPos.x, newPos.y]])
    )
  }
  show('a', 'b')
  // The place and size are those of the points alone.
  expect(screen.getByRole('textbox', { name: 'X' })).toHaveDisplayValue('100')
  expect(type('X', '80')).toEqual({
    a: [80, 100],
    b: [110, 50],
    h2: [280, 300],
    h3: [340, 270],
  })
  expect(type(i18n.t('editor.fieldWidth'), '60')).toEqual({
    a: [85, 100],
    b: [145, 50],
    h2: [485, 300],
    h3: [605, 270],
  })
  cleanup()
  // A handle alone moves alone.
  show('h2')
  expect(type('X', '310')).toEqual({ h2: [310, 300] })
})

it('aligns a stroke as a whole and single points one by one', () => {
  const makePath = (id: string, x: number, y: number) =>
    drawStroke(
      { id, closed: true, nodes: [] },
      {
        line: [
          { x, y, kind: 'oncurve' },
          { x: x + 300, y, kind: 'oncurve' },
          { x: x + 200, y: y - 200, kind: 'oncurve' },
        ],
        weight: { x: 40, y: 40 },
        cut: 'square',
        startWeight: 100,
        endWeight: 100,
      },
      'cubic'
    )!
  const paths = [makePath('one', 100, 700), makePath('two', 250, 400)]
  const layer = GLYPH.layers!['m']!
  const glyph = {
    ...GLYPH,
    layers: { m: { ...layer, paths: [...layer.paths, ...paths] } },
  }
  const onMoveSelection = vi.fn()
  renderWithProviders(
    <TransformCard
      glyph={glyph}
      selectedNodeIds={[
        'p:n1',
        ...paths.flatMap(({ id, nodes: all }) =>
          all.map((node) => `${id}:${node.id}`)
        ),
      ]}
      onMoveSelection={onMoveSelection}
      onPathOperation={vi.fn()}
      onOutlineOffset={vi.fn()}
    />
  )
  fireEvent.click(screen.getByLabelText(i18n.t('editor.alignLeft')))
  const updates = onMoveSelection.mock.lastCall![0] as Array<{
    pathId: string
    newPos: { x: number; y: number }
  }>
  const placesOf = (id: string) =>
    updates.flatMap(({ pathId, newPos }) => (pathId === id ? [newPos] : []))
  expect(placesOf('p')).toEqual([{ x: 100, y: 0 }])
  expect(placesOf('one')).toEqual([])
  expect(placesOf('two')).toEqual(
    paths[1]!.nodes.map(({ x, y }) => ({ x: x - 150, y }))
  )
})

it('keeps a typed value while another field is stepped', () => {
  const onMoveSelection = renderCard()
  const x = screen.getByDisplayValue(/^100/)
  fireEvent.focus(x)
  fireEvent.change(x, { target: { value: '150' } })
  const [, stepY] = screen.getAllByLabelText(i18n.t('editor.incrementValue'))
  fireEvent.click(stepY)
  expect(onMoveSelection).toHaveBeenCalledOnce()
  expect(x).toHaveProperty('value', '150')
  fireEvent.blur(x)
  expect(onMoveSelection).toHaveBeenCalledTimes(2)
})

it('leaves an anchor alone when its fields are only visited', () => {
  const onCommit = vi.fn()
  renderWithProviders(
    <AnchorBehaviorTableRow
      row={{ id: 'a', glyphId: 'A', name: 'top', x: 10, y: 700, status: [] }}
      onCommit={onCommit}
      onDelete={vi.fn()}
    />
  )
  const [, x] = screen.getAllByRole('textbox')
  fireEvent.focus(x)
  fireEvent.blur(x)
  expect(onCommit).not.toHaveBeenCalled()

  fireEvent.change(x, { target: { value: '105' } })
  fireEvent.blur(x)
  expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ x: 105 }))
})
