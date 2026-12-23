// @vitest-environment happy-dom
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { GlyphData, PathData } from '@/domain'
import { Toaster } from '@/components/ui/toaster'
import { BatchRoundCornersCard } from '@/features/common/corners/BatchRoundCornersCard'
import { stepHistory } from '@/features/common/stepHistory'
import { roundGlyphs } from '@/features/common/corners/roundGlyphs'
import { RoundCornersCard } from '@/features/common/corners/RoundCornersCard'
import { readContour, writeContour } from '@/lib/curves/contour'
import { listPoints, makePath, off, on } from '@/lib/curves/testOutlines'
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

it('adds no step when the outline has that radius already', async () => {
  renderWithProviders(<Editor />)
  await screen.findByText('這套字體常用 24')
  type('30')
  fireEvent.keyDown(field(), { key: 'Enter' })
  const { fontData } = useStore.getState()
  fireEvent.click(button('做成圓角'))
  fireEvent.click(button('做成圓角'))
  expect(undoSteps()).toBe(1)
  expect(useStore.getState().fontData).toBe(fontData)
})

it('takes only the preview away with undo in the field', async () => {
  renderWithProviders(<Editor />)
  await screen.findByText('這套字體常用 24')
  type('30')
  expect(screen.getByRole('status')).toHaveTextContent(
    '預覽：4 個角會變成圓角。'
  )
  fireEvent.keyDown(field(), { key: 'z', metaKey: true })
  fireEvent.blur(field())
  expect(preview()).toBeNull()
  expect(undoSteps()).toBe(0)
})

it('lets a preview that was taken away stay away', async () => {
  renderWithProviders(<Editor />)
  await screen.findByText('這套字體常用 24')
  type('30')
  act(() => useStore.getState().setOutlinePreview(null))
  expect(field().value).toBe('30')
  fireEvent.blur(field())
  expect(pointsOf('A')).toHaveLength(4)
})

it('takes along a master that was made to fit in between', async () => {
  const boldOf = () =>
    useStore.getState().fontData!.glyphs.A!.layers!.bold!.paths
  act(() => {
    const { fontData, loadProjectState } = useStore.getState()
    const { light } = fontData!.glyphs.A!.layers!
    const triangle = makePath([on(0, 0), on(300, 0), on(0, 200)], true, 'p')
    loadProjectState('masters', 'A', {
      ...fontData!,
      glyphs: {
        ...fontData!.glyphs,
        A: {
          ...fontData!.glyphs.A!,
          layers: {
            light: light!,
            bold: {
              ...light!,
              id: 'bold',
              associatedMasterId: 'bold',
              paths: [triangle],
            },
          },
        },
      },
    })
  })
  renderWithProviders(<Editor />)
  await screen.findByText('這套字體常用 24')
  fireEvent.click(button('做成圓角'))
  expect(boldOf()[0]!.nodes).toHaveLength(3)
  act(() => {
    useStore.getState().applyOutlineEdits([
      {
        glyphId: 'A',
        layers: { bold: { from: boldOf(), to: [rounded(24)] } },
      },
    ])
  })
  type('40')
  fireEvent.keyDown(field(), { key: 'Enter' })
  expect(pointsOf('A')).toContainEqual([40, 0])
  expect(listPoints(boldOf()[0]!)).toContainEqual([40, 0])
})

it('skips a glyph that cannot be handled and says so', async () => {
  const broken = makeGlyph('B', box())
  Object.defineProperty(broken.layers!.light!.paths[0], 'nodes', {
    get: () => {
      throw new Error('broken')
    },
  })
  const glyphs = { A: makeGlyph('A', box()), B: broken }
  const result = await roundGlyphs({ glyphs }, ['B', 'A'], {
    masterId: 'light',
    limit: 60,
    radius: 20,
    roundsInner: null,
    fonts: null,
  })
  expect(result.failed).toBe(1)
  expect(result.edits.map(({ glyphId }) => glyphId)).toEqual(['A'])
})

const startDrag = () => {
  const thumb = screen.getByRole('slider')
  const control = thumb.closest<HTMLElement>('[data-part="control"]')!
  control.getBoundingClientRect = () => new DOMRect(0, 0, 200, 20)
  const at = (clientX: number) => ({ clientX, clientY: 10, button: 0 })
  fireEvent.pointerDown(control, at(50))
  return {
    thumb,
    move: async (x: number) => {
      fireEvent.pointerMove(document, { ...at(x), buttons: 1 })
      await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
    },
    end: async () => {
      fireEvent.pointerUp(document, at(100))
      await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
    },
  }
}

it('saves a drag when it ends', async () => {
  renderWithProviders(<Editor />)
  await screen.findByText('這套字體常用 24')
  const { move, end } = startDrag()
  await move(60)
  await move(70)
  expect(preview()).not.toBeNull()
  await end()
  expect(preview()).toBeNull()
  expect(undoSteps()).toBe(1)
})

it.each(['Escape', 'undo'])('ends the drag with %s', async (way) => {
  renderWithProviders(<Editor />)
  await screen.findByText('這套字體常用 24')
  const { thumb, move, end } = startDrag()
  await move(60)
  expect(preview()).not.toBeNull()
  if (way === 'undo') act(() => stepHistory('undo'))
  else fireEvent.keyDown(thumb, { key: 'Escape' })
  expect(preview()).toBeNull()
  await move(80)
  expect(preview()).toBeNull()
  await end()
  expect(undoSteps()).toBe(0)
  expect(pointsOf('A')).toHaveLength(4)
})

it('undoes the preview first and the last step only then', async () => {
  renderWithProviders(<Editor />)
  await screen.findByText('這套字體常用 24')
  fireEvent.click(button('做成圓角'))
  const rounded = pointsOf('A')
  type('40')
  expect(preview()).not.toBeNull()
  act(() => stepHistory('undo'))
  expect(preview()).toBeNull()
  expect(pointsOf('A')).toEqual(rounded)
  expect(undoSteps()).toBe(1)
  act(() => stepHistory('undo'))
  expect(pointsOf('A')).toHaveLength(4)
})

it('selects the number again after Enter', async () => {
  renderWithProviders(<Editor />)
  await screen.findByText('這套字體常用 24')
  type('30')
  const select = vi.spyOn(field(), 'select')
  fireEvent.keyDown(field(), { key: 'Enter' })
  await waitFor(() => expect(select).toHaveBeenCalled())
})

it('goes back a step with undo in the field after Enter', async () => {
  renderWithProviders(<Editor />)
  await screen.findByText('這套字體常用 24')
  type('30')
  fireEvent.keyDown(field(), { key: 'Enter' })
  expect(undoSteps()).toBe(1)
  fireEvent.keyDown(field(), { key: 'z', metaKey: true })
  expect(undoSteps()).toBe(0)
  expect(pointsOf('A')).toHaveLength(4)
  fireEvent.keyDown(field(), { key: 'Z', metaKey: true, shiftKey: true })
  expect(undoSteps()).toBe(1)
  expect(pointsOf('A').length).toBeGreaterThan(4)
})

it('leaves a glyph with inner corners only as it is until the switch is on', async () => {
  const dish = makePath([
    on(150, 0, 'cubic', true),
    off(230, 0),
    off(300, 70),
    on(300, 150, 'cubic', true),
    off(300, 230),
    off(230, 300),
    on(150, 300, 'cubic', true),
    off(70, 300),
    off(0, 230),
    on(0, 150, 'cubic', true),
    off(0, 70),
    off(70, 0),
  ])
  const hole = makePath(
    [on(90, 90), on(90, 210), on(210, 210), on(210, 90)],
    true,
    'hole'
  )
  const glyph = makeGlyph('A', dish)
  glyph.layers!.light!.paths.push(hole)
  useStore.getState().loadProjectState(`project-${(projects += 1)}`, 'A', {
    unitsPerEm: 1000,
    glyphs: { A: glyph },
  })
  useStore.getState().setSelectedGlyphId('A')
  useStore.temporal.getState().clear()
  const holePoints = () =>
    useStore.getState().fontData!.glyphs.A!.layers!.light!.paths[1]!.nodes
      .length
  renderWithProviders(<Editor />)
  const [inner] = await screen.findAllByRole('checkbox')
  expect(inner).not.toBeChecked()
  expect(screen.getByText('整個字 0 個角')).toBeInTheDocument()
  fireEvent.click(button('做成圓角'))
  expect(undoSteps()).toBe(0)
  fireEvent.click(inner!)
  expect(await screen.findByText('整個字 4 個角')).toBeInTheDocument()
  fireEvent.click(button('做成圓角'))
  expect(holePoints()).toBeGreaterThan(4)
  expect(undoSteps()).toBe(1)
})
