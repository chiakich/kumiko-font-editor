// @vitest-environment happy-dom
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { GlyphData, PathData } from '@/domain'
import { Toaster } from '@/components/ui/toaster'
import { BatchRoundCornersCard } from '@/features/common/corners/BatchRoundCornersCard'
import { RoundCornersCard } from '@/features/common/corners/RoundCornersCard'
import { readContour, writeContour } from '@/lib/curves/contour'
import { listPoints, makePath, on } from '@/lib/curves/testOutlines'
import { roundCorners } from '@/lib/corners/roundCorners'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const box = () =>
  makePath([on(0, 0), on(300, 0), on(300, 200), on(0, 200)], true, 'p')

const rounded = (radius: number) => {
  const contour = readContour(box())!
  const targets = contour.knots.map(({ id }) => ({
    knotId: id,
    radii: [radius],
  }))
  return writeContour(roundCorners([contour], targets, 'cubic').contours[0]!)
}

const makeGlyph = (id: string, path: PathData): GlyphData => ({
  id,
  name: id,
  activeLayerId: 'light',
  layers: {
    light: {
      id: 'light',
      name: 'light',
      type: 'master',
      associatedMasterId: 'light',
      paths: [path],
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width: 400, lsb: 0, rsb: 100 },
    },
  },
})

let projects = 0
const open = (drawn: () => PathData) => {
  const others = [...Array(6)].map((_, index) => `done${index}`)
  useStore.getState().loadProjectState(`project-${(projects += 1)}`, 'A', {
    unitsPerEm: 1000,
    glyphs: Object.fromEntries([
      ['A', makeGlyph('A', box())],
      ['B', makeGlyph('B', box())],
      ...others.map((id) => [id, makeGlyph(id, drawn())]),
    ]),
  })
  useStore.getState().setSelectedGlyphId('A')
  useStore.temporal.getState().clear()
}

const undoSteps = () => useStore.temporal.getState().pastStates.length
const pointsOf = (id: string) =>
  listPoints(useStore.getState().fontData!.glyphs[id]!.layers!.light!.paths[0]!)
const preview = () => useStore.getState().outlinePreview

function Editor({ isReadOnly = false }: { isReadOnly?: boolean }) {
  const glyph = useStore((state) => state.fontData?.glyphs.A)
  const nodeIds = useStore((state) => state.selectedNodeIds)
  const segment = useStore((state) => state.selectedSegment)
  return glyph ? (
    <RoundCornersCard
      glyph={glyph}
      selection={{ nodeIds, segment }}
      isReadOnly={isReadOnly}
    />
  ) : null
}

const field = () => screen.getByRole<HTMLInputElement>('textbox')
const button = (name: string) => screen.getByRole('button', { name })
const type = (value: string) => fireEvent.change(field(), { target: { value } })

beforeEach(() => open(() => rounded(24)))
afterEach(() => {
  act(() => useStore.getState().closeProjectState())
})

it('offers the radius of the font and gives it to the whole glyph', async () => {
  renderWithProviders(<Editor />)
  expect(await screen.findByText('這套字體常用 24')).toBeInTheDocument()
  expect(field().value).toBe('24')
  fireEvent.click(button('做成圓角'))
  expect(pointsOf('A')).toContainEqual([24, 0])
  expect(screen.getByRole('status')).toHaveTextContent('4 個角是圓角了。')
  expect(undoSteps()).toBe(1)
  fireEvent.click(button('還原成直角'))
  expect(pointsOf('A')).toEqual(listPoints(box()))
})

it('says so when the font is sharp, and starts small', async () => {
  act(() => open(box))
  renderWithProviders(<Editor />)
  expect(await screen.findByText(/角多半是直的/)).toBeInTheDocument()
  expect(field().value).toBe('10')
})

it('shows a typed radius and sets it once, in one step', async () => {
  renderWithProviders(<Editor />)
  await screen.findByText('這套字體常用 24')
  type('3')
  type('30')
  expect(listPoints(preview()!.paths[0]!)).toContainEqual([30, 0])
  expect(pointsOf('A')).toHaveLength(4)
  expect(undoSteps()).toBe(0)
  fireEvent.keyDown(field(), { key: 'Enter' })
  fireEvent.blur(field())
  expect(pointsOf('A')).toContainEqual([30, 0])
  expect(preview()).toBeNull()
  expect(undoSteps()).toBe(1)
  type('50')
  fireEvent.blur(field())
  expect(pointsOf('A')).toContainEqual([50, 0])
  expect(pointsOf('A')).toHaveLength(16)
  expect(undoSteps()).toBe(2)
})

it('forgets the preview with Escape and when the selection changes', async () => {
  renderWithProviders(<Editor />)
  await screen.findByText('這套字體常用 24')
  type('30')
  fireEvent.keyDown(field(), { key: 'Escape' })
  fireEvent.blur(field())
  expect(preview()).toBeNull()
  type('30')
  act(() => {
    const { nodes } =
      useStore.getState().fontData!.glyphs.A!.layers!.light!.paths[0]!
    useStore.getState().setSelectedNodeIds([`p:${nodes[0]!.id}`])
  })
  expect(preview()).toBeNull()
  fireEvent.blur(field())
  expect(pointsOf('A')).toHaveLength(4)
  expect(undoSteps()).toBe(0)
})

it('sets a pending radius before the canvas gets the click', async () => {
  renderWithProviders(<Editor />)
  await screen.findByText('這套字體常用 24')
  type('30')
  fireEvent.pointerDown(document.body)
  expect(pointsOf('A')).toContainEqual([30, 0])
  fireEvent.blur(field())
  expect(undoSteps()).toBe(1)
})

it('is off where the glyph cannot be edited', async () => {
  renderWithProviders(<Editor isReadOnly />)
  await screen.findByText('這套字體常用 24')
  expect(field()).toBeDisabled()
  expect(button('做成圓角')).toBeDisabled()
  expect(button('還原成直角')).toBeDisabled()
})

it('rounds many glyphs in one step', async () => {
  renderWithProviders(
    <>
      <BatchRoundCornersCard
        glyphIds={['A', 'B']}
        onLoadGlyphs={() => Promise.resolve()}
      />
      <Toaster />
    </>
  )
  await screen.findByText('這套字體常用 24')
  type('40')
  fireEvent.click(button('做成圓角'))
  expect(await screen.findByText('共修改 2 個字。')).toBeInTheDocument()
  expect(pointsOf('A')).toContainEqual([40, 0])
  expect(pointsOf('B')).toContainEqual([40, 0])
  expect(undoSteps()).toBe(1)
  await waitFor(() => expect(button('做成圓角')).toBeEnabled())
})
