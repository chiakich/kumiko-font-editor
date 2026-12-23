// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { GlyphData } from '@/domain'
import { AnchorBehaviorTableRow } from '@/features/editor/rightPanel/behaviors/AnchorBehaviorTableRow'
import { TransformCard } from '@/features/editor/rightPanel/components/TransformCard'
import i18n from '@/i18n'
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
  const x = screen.getByDisplayValue(/^100/)
  fireEvent.focus(x)
  fireEvent.blur(x)
  expect(onMoveSelection).not.toHaveBeenCalled()

  fireEvent.focus(x)
  fireEvent.change(x, { target: { value: '200' } })
  fireEvent.blur(x)
  expect(onMoveSelection).toHaveBeenCalledOnce()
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
