// @vitest-environment happy-dom
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))
vi.mock('@/lib/glyph/glyphwikiVariants', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getGlyphwikiVariantMap: async () => new Map([['⺅', '亻']]),
}))
vi.mock('@/lib/glyph/glyphwikiComposition', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/lib/glyph/glyphwikiComposition')>()
  const map = new Map(
    [
      '休\t亻:12,15,71,186:01\t木:58,14,182,185:02',
      '仕\t亻:13,15,70,186:01\t士:61,19,187,173:j',
      '付\t亻:13,15,70,186:01\t寸:61,19,187,173',
      '从\t人:10,20,90,185\t人:100,20,190,185',
      '酩\t酉:12,31,96,166\t名:100,14,190,185',
      '銘\t金:10,14,90,185\t名:100,14,190,185',
      '茗\t艹:14,10,186,60\t名:20,70,180,190',
    ].map((line) => {
      const { target, parts } = original.parseCompositionLine(line)!
      return [target, parts] as const
    })
  )
  return { ...original, getGlyphwikiCompositionMap: async () => map }
})

import type { GlyphData, PathData } from '@/domain'
import { getShownPartPreview } from '@/features/editor/canvas/workspace/hooks/useCanvasSceneModelSync'
import { PartFormSection } from '@/features/editor/leftPanel/components/PartFormSection'
import {
  getPlacedParts,
  rememberPlacedPart,
} from '@/features/editor/leftPanel/utils/placedParts'
import { setFitsParts } from '@/lib/preferences/fitPartsPreference'
import { drawStroke } from '@/lib/strokes/reshapeStroke'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const rect = (
  id: string,
  xMin: number,
  yMin: number,
  xMax: number,
  yMax: number
): PathData => ({
  id,
  closed: true,
  nodes: [
    [xMin, yMin],
    [xMax, yMin],
    [xMax, yMax],
    [xMin, yMax],
  ].map(([x, y], index) => ({
    id: `${id}-${index}`,
    x: x!,
    y: y!,
    kind: 'oncurve' as const,
    segmentType: 'line' as const,
  })),
})
const glyph = (character: string, paths: PathData[]): GlyphData => ({
  id: character,
  name: character,
  unicodes: [character.codePointAt(0)!.toString(16).toUpperCase()],
  activeLayerId: 'm',
  layerOrder: ['m'],
  layers: {
    m: {
      id: 'm',
      name: 'm',
      type: 'master',
      paths,
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width: 1000, lsb: 0, rsb: 0 },
    },
  },
})

const pathsOfTarget = () =>
  useStore.getState().fontData!.glyphs['休']!.layers!.m!.paths

function Section() {
  const target = useStore((state) => state.fontData!.glyphs['休']!)
  return <PartFormSection component="⺅" glyph={target} />
}

beforeEach(() => {
  useStore.getState().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphs: {
      休: glyph('休', [
        rect('ren', 60, -50, 350, 800),
        rect('mu', 290, -40, 910, 805),
      ]),
      仕: glyph('仕', [
        rect('ren2', 65, -50, 340, 805),
        rect('shi', 305, 15, 935, 785),
      ]),
      从: glyph('从', [
        rect('ren3', 55, -40, 450, 780),
        rect('ren4', 500, -40, 950, 780),
      ]),
    },
  })
  useStore.temporal.getState().clear()
})
afterEach(() => {
  setFitsParts(true)
  useStore.getState().closeProjectState()
})

it('suggests the form for the position, previews a swap, then applies it', async () => {
  const user = userEvent.setup()
  renderWithProviders(<Section />)

  const suggested = await screen.findByRole('button', { name: /亻/ })
  expect(suggested).toHaveTextContent('建議')
  expect(suggested).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: /𠆢/ })).toBeDisabled()
  expect(await screen.findByRole('button', { name: '仕' })).toBeVisible()

  await user.click(screen.getByRole('button', { name: '人' }))
  await user.click(await screen.findByRole('button', { name: '从' }))
  await waitFor(() =>
    expect(
      useStore.getState().partReplacementPreview?.removed.map(({ id }) => id)
    ).toEqual(['ren'])
  )
  expect(useStore.getState().partReplacementPreview!.added).toHaveLength(1)
  expect(pathsOfTarget().map(({ id }) => id)).toEqual(['ren', 'mu'])

  await user.click(screen.getByRole('button', { name: '取代原本的部件' }))
  expect(pathsOfTarget()).toHaveLength(2)
  expect(pathsOfTarget()[0]!.id).toBe('mu')
  expect(useStore.getState().partReplacementPreview).toBeNull()
  expect(useStore.getState().selectedNodeIds).toEqual(
    pathsOfTarget()[1]!.nodes.map(({ id }) => `${pathsOfTarget()[1]!.id}:${id}`)
  )

  act(() => useStore.temporal.getState().undo())
  expect(pathsOfTarget().map(({ id }) => id)).toEqual(['ren', 'mu'])
})

it('knows the part before anyone hears that it was put in', async () => {
  const user = userEvent.setup()
  renderWithProviders(<Section />)
  await user.click(await screen.findByRole('button', { name: '人' }))
  await user.click(await screen.findByRole('button', { name: '从' }))
  const known: number[] = []
  const unsubscribe = useStore.subscribe(({ fontData }, before) => {
    if (fontData !== before.fontData) {
      known.push(getPlacedParts('p', '休', 'm').size)
    }
  })
  await user.click(screen.getByRole('button', { name: '取代原本的部件' }))
  unsubscribe()
  expect(known[0]).toBe(1)
})

it('offers a missing part on the canvas, but not to whoever draws it', async () => {
  const user = userEvent.setup()
  setGlyphs([glyph('休', [rect('mu', 290, -40, 910, 805)])])
  renderWithProviders(<Section />)
  const preview = () => useStore.getState().partReplacementPreview
  await waitFor(() => expect(preview()?.added).toHaveLength(1))
  expect(getShownPartPreview(preview(), 'pointer')).toBe(preview())
  expect(getShownPartPreview(preview(), 'stroke')).toBeNull()
  expect(getShownPartPreview(preview(), 'pen')).toBeNull()

  await user.click(screen.getByRole('button', { name: '人' }))
  await waitFor(() => expect(preview()?.isSuggested).toBe(false))
  expect(getShownPartPreview(preview(), 'pen')).toBe(preview())
})

it('chooses nothing in advance over strokes that are there', async () => {
  const user = userEvent.setup()
  const stroke = drawStroke(
    { id: 'hand', closed: true, nodes: [] },
    {
      line: [
        { kind: 'oncurve', x: 200, y: 800 },
        { kind: 'oncurve', x: 200, y: -60 },
      ],
      weight: { x: 60, y: 60 },
      cut: 'square',
      startWeight: 100,
      endWeight: 100,
    },
    'cubic'
  )!
  setGlyphs([glyph('休', [stroke, rect('mu', 290, -40, 910, 805)])])
  renderWithProviders(<Section />)
  const source = await screen.findByRole('button', { name: '仕' })
  expect(source).toHaveAttribute('aria-pressed', 'false')
  expect(screen.getByRole('button', { name: '放進來' })).toBeDisabled()
  expect(screen.getByText(/^這裡已經有手畫的筆畫/)).toBeVisible()
  expect(useStore.getState().partReplacementPreview).toBeNull()

  await user.click(source)
  await user.click(screen.getByRole('button', { name: '放進來' }))
  expect(
    pathsOfTarget()
      .map(({ id }) => id)
      .slice(0, 2)
  ).toEqual(['hand', 'mu'])
  expect(pathsOfTarget()).toHaveLength(3)
})

it('swaps out exactly the outlines an earlier swap put in', async () => {
  const user = userEvent.setup()
  renderWithProviders(<Section />)
  await user.click(await screen.findByRole('button', { name: '人' }))
  await user.click(await screen.findByRole('button', { name: '从' }))
  await user.click(screen.getByRole('button', { name: '取代原本的部件' }))
  const swappedIn = pathsOfTarget()[1]!.id

  // Drawn far outside the slot, so only its id tells it apart.
  const moved = pathsOfTarget()[1]!.nodes.map((node) => ({
    nodeId: node.id,
    pathId: swappedIn,
    newPos: { x: node.x + 450, y: node.y },
  }))
  act(() => useStore.getState().updateNodePositions('休', moved))

  await user.click(screen.getByRole('button', { name: /亻/ }))
  await user.click(await screen.findByRole('button', { name: '仕' }))
  await waitFor(() =>
    expect(
      useStore.getState().partReplacementPreview?.removed.map(({ id }) => id)
    ).toEqual([swappedIn])
  )
})

it('shows nothing for a part without a known position', async () => {
  const { container } = renderWithProviders(
    <PartFormSection
      component="火"
      glyph={useStore.getState().fontData!.glyphs['休']!}
    />
  )
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  expect(container.querySelector('button')).toBeNull()
})

it('offers nothing for a glyph whose strokes are merged', async () => {
  useStore.setState((state) => ({
    fontData: {
      ...state.fontData!,
      glyphs: {
        ...state.fontData!.glyphs,
        休: glyph('休', [rect('merged', 60, -50, 910, 805)]),
      },
    },
  }))
  renderWithProviders(<Section />)
  expect(await screen.findByText(/沒辦法只換這一個/)).toBeVisible()
  expect(screen.queryByRole('button')).toBeNull()
})

const setGlyphs = (glyphs: GlyphData[]) => {
  useStore.setState((state) => ({
    fontData: {
      ...state.fontData!,
      glyphs: {
        ...state.fontData!.glyphs,
        ...Object.fromEntries(glyphs.map((item) => [item.id, item])),
      },
    },
  }))
  useStore.temporal.getState().clear()
}
const shi = rect('shi', 305, 15, 935, 785)
const pathsOf = (id: string) =>
  useStore.getState().fontData!.glyphs[id]!.layers!.m!.paths
const openBatch = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: '套用到其他字…' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^全/ })).toBeEnabled()
  )
}

it('copies the part to the glyphs that miss it in one undo step', async () => {
  const user = userEvent.setup()
  setGlyphs([
    glyph('仕', [shi]),
    glyph('付', [rect('ren5', 65, -50, 340, 805), shi]),
  ])
  renderWithProviders(<Section />)
  await openBatch(user)
  await user.click(screen.getByRole('button', { name: '套用到 1 個字' }))

  await waitFor(() => expect(pathsOf('仕')).toHaveLength(2))
  expect(pathsOf('仕')[0]!.id).toBe('shi')
  expect(pathsOfTarget().map(({ id }) => id)).toEqual(['ren', 'mu'])
  expect(useStore.getState().dirtyGlyphIds).toEqual(['仕'])

  act(() => useStore.temporal.getState().undo())
  expect(pathsOf('仕').map(({ id }) => id)).toEqual(['shi'])
})

it('selects nothing in advance when the source part looks badly cut', async () => {
  const user = userEvent.setup()
  setGlyphs([
    glyph('休', [
      rect('ren', 60, -50, 200, 800),
      rect('stray', 210, -50, 350, 800),
      rect('mu', 290, -40, 910, 805),
    ]),
    glyph('仕', [shi]),
    glyph('付', [rect('ren5', 65, -50, 340, 805), shi]),
  ])
  renderWithProviders(<Section />)
  await openBatch(user)
  expect(screen.getByText(/可能多切或少切了一筆/)).toBeVisible()
  expect(screen.getByRole('button', { name: '套用到 0 個字' })).toBeDisabled()
})

it('explains why nothing is selected without glyphs to compare', async () => {
  const user = userEvent.setup()
  setGlyphs([glyph('仕', [shi])])
  renderWithProviders(<Section />)
  await openBatch(user)
  expect(screen.getByText(/沒辦法對照/)).toBeVisible()
  expect(screen.getByRole('button', { name: '套用到 0 個字' })).toBeDisabled()
})

it('offers a swapped part to the glyphs that use its form', async () => {
  const user = userEvent.setup()
  renderWithProviders(<Section />)
  await user.click(await screen.findByRole('button', { name: '人' }))
  await user.click(await screen.findByRole('button', { name: '从' }))
  await user.click(screen.getByRole('button', { name: '取代原本的部件' }))
  await user.click(await screen.findByRole('button', { name: '套用到其他字…' }))
  expect(await screen.findByText('把「人」套用到其他字')).toBeVisible()
})

it('does not touch a glyph that changed after it was compared', () => {
  // Same ids in another order of outlines, as after an import.
  const expectedPaths = [
    { ...pathsOf('仕')[1]!, id: 'ren2' },
    { ...pathsOf('仕')[0]!, id: 'shi' },
  ]
  const changed = useStore.getState().replacePathsInGlyphs([
    {
      glyphId: '仕',
      layerId: 'm',
      expectedPaths,
      removedPathIds: ['ren2'],
      paths: [rect('new', 0, 0, 10, 10)],
    },
  ])
  expect(changed).toEqual([])
  expect(useStore.getState().dirtyGlyphIds).toEqual([])
})

it('says why nothing can be put into an interpolated view', async () => {
  useStore.getState().setDesignspaceScrubbing(true)
  renderWithProviders(<Section />)
  expect(await screen.findByText(/這是內插出來的樣子/)).toBeVisible()
  act(() => useStore.getState().setDesignspaceScrubbing(false))
  expect(await screen.findByRole('button', { name: /亻/ })).toBeVisible()
})

it('offers a part beside one that was put in too wide', async () => {
  act(() =>
    useStore
      .getState()
      .replacePaths('休', ['ren', 'mu'], [rect('wide', 60, -40, 910, 805)])
  )
  rememberPlacedPart(
    ['p', '休', 'm'],
    { x1: 58, y1: 14, x2: 182, y2: 185 },
    { form: '木', pathIds: pathsOfTarget().map(({ id }) => id) }
  )
  renderWithProviders(<Section />)
  expect(
    await screen.findByRole('button', { name: '放進來' })
  ).toBeInTheDocument()
})

const withCorner = (item: GlyphData): GlyphData => ({
  ...item,
  layers: {
    m: {
      ...item.layers!.m!,
      hints: [{ type: 'Corner', name: '_corner.x', origin: [0, 1] }],
    },
  },
})

it('takes no part from a character that is not all shown, nor changes it', async () => {
  const user = userEvent.setup()
  setGlyphs([
    withCorner(glyph('仕', [rect('ren2', 65, -50, 340, 805), shi])),
    glyph('付', [rect('ren5', 65, -50, 340, 805), shi]),
  ])
  renderWithProviders(<Section />)
  expect(await screen.findByRole('button', { name: '付' })).toBeVisible()
  expect(screen.queryByRole('button', { name: '仕' })).toBeNull()

  act(() => setGlyphs([withCorner(glyph('仕', [shi]))]))
  await openBatch(user)
  expect(screen.getByRole('button', { name: '套用到 0 個字' })).toBeDisabled()
})

it('offers a part of another size when there is no better one', async () => {
  setFitsParts(false)
  const user = userEvent.setup()
  setGlyphs([
    glyph('銘', [rect('jin', 50, -50, 440, 805)]),
    glyph('名', [rect('ming', 60, -50, 930, 820)]),
    glyph('茗', [
      rect('cao', 70, 580, 930, 830),
      rect('ming2', 100, -70, 900, 520),
    ]),
  ])
  const target = useStore.getState().fontData!.glyphs['銘']!
  renderWithProviders(<PartFormSection component="名" glyph={target} />)

  expect(await screen.findByText(/大小不同/)).toBeVisible()
  await user.click(await screen.findByRole('button', { name: '名' }))
  expect(screen.getByRole('button', { name: '茗' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: '放進來' }))
  expect(pathsOf('銘')).toHaveLength(2)
})

it('takes a part from a character that is drawn far below the boxes', async () => {
  setGlyphs([
    glyph('銘', [rect('jin', 50, -50, 440, 805)]),
    glyph('名', [rect('ming', 60, -50, 930, 820)]),
    glyph('酩', [
      rect('you', 60, -80, 480, 595),
      rect('ming2', 500, -175, 950, 680),
    ]),
  ])
  const target = useStore.getState().fontData!.glyphs['銘']!
  renderWithProviders(<PartFormSection component="名" glyph={target} />)

  expect(await screen.findByRole('button', { name: '酩' })).toBeVisible()
  expect(screen.queryByRole('button', { name: '名' })).toBeNull()
  expect(screen.queryByText(/大小不同/)).toBeNull()
})
