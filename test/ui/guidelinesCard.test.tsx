// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { GlyphGuideline } from '@/domain'
import { GuidelinesCard } from '@/features/editor/rightPanel/components/GuidelinesCard'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const WAIST: GlyphGuideline = {
  id: 'g0',
  x: 0,
  y: 380,
  angle: 0,
  name: '腰線',
}

function Card({ isReadOnly = false }) {
  const layer = useStore((state) => state.fontData!.glyphs.A.layers!.L)
  return <GuidelinesCard glyphId="A" layer={layer} isReadOnly={isReadOnly} />
}

beforeEach(() => {
  useStore.getState().loadProjectState('p', 'P', {
    glyphOrder: ['A'],
    unitsPerEm: 1000,
    lineMetricsHorizontalLayout: {
      ascender: { value: 880 },
      descender: { value: -120 },
    },
    sources: {
      L: { id: 'L', name: 'Light', location: {}, guidelines: [WAIST] },
    },
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: 'L',
        unicodes: [],
        layers: {
          L: {
            id: 'L',
            name: 'L',
            type: 'master',
            associatedMasterId: 'L',
            paths: [],
            componentRefs: [],
            anchors: [],
            guidelines: [],
            metrics: { width: 1000, lsb: 0, rsb: 0 },
          },
        },
      },
    },
  })
  useStore.getState().setShowGuidelines(true)
  useStore.temporal.getState().clear()
})
afterEach(() => {
  cleanup()
  useStore.getState().closeProjectState()
})

const fontGuides = () =>
  useStore.getState().fontData!.sources!.L.guidelines ?? []
const steps = () => useStore.temporal.getState().pastStates.length

it('saves what is typed once, when the field is left', () => {
  renderWithProviders(<Card />)
  fireEvent.click(screen.getByText('腰線'))
  const field = screen.getByLabelText('Y')
  fireEvent.focus(field)
  fireEvent.change(field, { target: { value: '39' } })
  fireEvent.change(field, { target: { value: '392.5' } })
  expect(fontGuides()[0].y).toBe(380)
  fireEvent.blur(field)
  expect(fontGuides()[0].y).toBe(392.5)
  expect(steps()).toBe(1)
})

it('saves what is typed when a click on the canvas closes the fields', async () => {
  renderWithProviders(<Card />)
  fireEvent.click(screen.getByText('腰線'))
  fireEvent.change(screen.getByLabelText('Y'), { target: { value: '400' } })
  useStore.getState().selectGuideline(null)
  await screen.findByText('Y 400')
  expect(fontGuides()[0].y).toBe(400)
})

it('ignores an empty number', () => {
  renderWithProviders(<Card />)
  fireEvent.click(screen.getByText('腰線'))
  const field = screen.getByLabelText<HTMLInputElement>('Y')
  fireEvent.change(field, { target: { value: '' } })
  fireEvent.blur(field)
  expect(field.value).toBe('380')
  expect(steps()).toBe(0)
})

it('drops what was typed before the guide was moved', async () => {
  renderWithProviders(<Card />)
  fireEvent.click(screen.getByText('腰線'))
  fireEvent.change(screen.getByLabelText('Y'), { target: { value: '999' } })
  const { selectGuideline, updateGuideline } = useStore.getState()
  updateGuideline('A', { scope: 'font', id: 'g0' }, { y: 420 })
  await screen.findByDisplayValue('420')
  fireEvent.blur(screen.getByLabelText('Y'))
  selectGuideline(null)
  await screen.findByText('Y 420')
  expect(fontGuides()[0].y).toBe(420)
  expect(steps()).toBe(1)
})

it('asks the canvas to place a new guide', async () => {
  renderWithProviders(<Card />)
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: /這個字|This glyph/ }))
  await user.click(
    await screen.findByRole('menuitem', { name: /垂直|Vertical/ })
  )
  expect(useStore.getState().guidelineRequest).toEqual({
    glyphId: 'A',
    scope: 'glyph',
    angle: 90,
    body: { xMin: 0, yMin: -120, xMax: 1000, yMax: 880 },
    guides: [WAIST],
  })
})

it('changes nothing in a read-only view', () => {
  renderWithProviders(<Card isReadOnly />)
  for (const button of screen.getAllByRole('button').slice(1)) {
    expect(button).toHaveProperty('disabled', true)
  }
})
