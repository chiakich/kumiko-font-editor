// @vitest-environment happy-dom
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))
vi.mock('@/lib/glyph/glyphwikiVariants', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getGlyphwikiVariantMap: async () => new Map(),
}))
vi.mock('@/lib/glyph/glyphwikiComposition', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/lib/glyph/glyphwikiComposition')>()
  const map = new Map(
    [
      '湖\t氵:11,20,60,184:01\t胡:61,15,177,188:j',
      '湘\t氵:11,20,60,184:01\t相:61,16,176,186:02',
    ].map((line) => {
      const { target, parts } = original.parseCompositionLine(line)!
      return [target, parts] as const
    })
  )
  return { ...original, getGlyphwikiCompositionMap: async () => map }
})
vi.mock('@/lib/project/projectRepository', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadProjectGlyphGeometryClosure: vi.fn(async () => []),
}))

import type { GlyphData, PathData } from '@/domain'
import { CompareBar } from '@/features/editor/compare/CompareBar'
import { CanvasTopBars, TOP_BARS_HEIGHT } from '@/features/editor/locks/LockBar'
import { CompareButton } from '@/features/editor/compare/CompareButton'
import {
  closeComparison,
  compareWith,
  offerCharacters,
  openComparison,
  stepComparison,
  useCompareStore,
} from '@/features/editor/compare/compareStore'
import { useComparison } from '@/features/editor/compare/useComparison'
import { LayerListCard } from '@/features/editor/rightPanel/components/LayerListCard'
import type { SceneController } from '@/features/editor/tools'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import type { SceneModel } from '@/sceneView'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

vi.stubGlobal(
  'Path2D',
  class {
    d: string
    constructor(d = '') {
      this.d = d
    }
  }
)

const rect = (
  xMin: number,
  yMin: number,
  xMax: number,
  yMax: number,
  closed = true
): PathData => ({
  id: `${xMin},${yMin}`,
  closed,
  nodes: [
    [xMin, yMin],
    [xMax, yMin],
    [xMax, yMax],
    [xMin, yMax],
  ].map(([x, y], index) => ({
    id: `${xMin},${yMin},${index}`,
    x: x!,
    y: y!,
    kind: 'oncurve' as const,
    segmentType: 'line' as const,
  })),
})
const layer = (id: string, paths: PathData[], extra = {}) => ({
  id,
  name: id,
  type: 'master' as const,
  associatedMasterId: id,
  paths,
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 1000, lsb: 0, rsb: 0 },
  ...extra,
})
const glyph = (
  character: string,
  layers: ReturnType<typeof layer>[],
  extra = {}
): GlyphData =>
  ({
    id: character,
    name: character,
    unicodes: [character.codePointAt(0)!.toString(16).toUpperCase()],
    activeLayerId: layers[0]?.id ?? null,
    layerOrder: layers.map(({ id }) => id),
    layers: Object.fromEntries(layers.map((item) => [item.id, item])),
    ...extra,
  }) as GlyphData

const own = (x: number) => [
  rect(x, -30, x + 200, 600),
  rect(310, -40, 880, 800),
]
const load = (glyphs: GlyphData[], font = {}) => {
  useStore.getState().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphs: Object.fromEntries(glyphs.map((item) => [item.id, item])),
    ...font,
  } as never)
  edit(glyphs[0]!.id)
  useStore.temporal.getState().clear()
}
const edit = (id: string) =>
  useStore.setState({
    selectedGlyphId: id,
    editorGlyphIds: [id],
    editorActiveGlyphIndex: 0,
  })
const offer = (glyphIds: string[], glyphId = '湖') =>
  offerCharacters({
    glyphId,
    component: '氵',
    previewId: glyphIds[0] ?? null,
    glyphIds,
  })

const sceneModel: SceneModel = {}
const controller = {
  sceneModel,
  canvasController: { requestUpdate: () => {} },
} as unknown as SceneController

function Canvas() {
  const ref = useRef<SceneController | null>(controller)
  const id = useStore((state) => state.selectedGlyphId)
  const comparison = useComparison(id, ref)
  return (
    <>
      <CompareButton />
      <CompareBar editedGlyphId={id} comparison={comparison} />
    </>
  )
}
const drawn = () =>
  sceneModel.comparedGlyph as unknown as
    | {
        fills: { d: string }[]
        outline: { d: string }
        x: number
        y: number
      }
    | undefined
const shown = () => useCompareStore.getState().glyphId
const field = () => screen.getByRole('textbox', { name: '疊在後面的字' })

beforeEach(() => {
  load([
    glyph('湖', [layer('m', own(55))]),
    glyph('湘', [layer('m', own(75))]),
    glyph('汗', [layer('m', own(65))]),
    glyph('空', [layer('m', [])]),
  ])
  offer(['湘', '空', '汗'])
})
afterEach(() => {
  useCompareStore.setState({
    projectId: null,
    isOpen: false,
    glyphId: null,
    align: 'whole',
    offered: null,
  })
  sceneModel.comparedGlyph = undefined
  useStore.getState().closeProjectState()
  vi.mocked(loadProjectGlyphGeometryClosure).mockClear()
})

it('opens with the first offered character and steps over blank ones', async () => {
  const user = userEvent.setup()
  renderWithProviders(<Canvas />)
  await user.click(screen.getByRole('button', { name: '疊字比對' }))
  expect(field()).toHaveValue('湘')
  expect(drawn()).toMatchObject({ x: 0, y: 0 })

  await user.click(screen.getByRole('button', { name: '換成下一個字' }))
  expect(shown()).toBe('汗')
  act(() => stepComparison(1))
  expect(shown()).toBe('湘')
  act(() => stepComparison(-1))
  expect(shown()).toBe('汗')

  await user.click(screen.getByRole('button', { name: '關閉疊字比對' }))
  expect(drawn()).toBeUndefined()
  // With and without, to see the difference.
  act(() => openComparison())
  expect(shown()).toBe('汗')
})

it('leaves the glyphs, the changes and the undo steps alone', () => {
  renderWithProviders(<Canvas />)
  const before = useStore.getState()
  act(() => compareWith('湘'))
  act(() => stepComparison(1))
  const after = useStore.getState()
  expect(after.fontData).toBe(before.fontData)
  expect(after.isDirty).toBe(before.isDirty)
  expect(useStore.temporal.getState().pastStates).toHaveLength(0)
})

it('aligns the shared part, and only measures again when asked to', async () => {
  const user = userEvent.setup()
  renderWithProviders(<Canvas />)
  act(() => compareWith('湘'))
  const partButton = () =>
    screen.findByRole('button', { name: '對齊部件「氵」' })
  await user.click(await partButton())
  expect(drawn()).toMatchObject({ x: -20, y: 0 })

  const moved = useStore
    .getState()
    .fontData!.glyphs['湖']!.layers!.m!.paths[0]!.nodes.map((node) => ({
      pathId: '55,-30',
      nodeId: node.id,
      newPos: { x: node.x + 10, y: node.y },
    }))
  act(() => useStore.getState().updateNodePositions('湖', moved))
  expect(drawn()).toMatchObject({ x: -20, y: 0 })
  await user.click(await partButton())
  expect(drawn()).toMatchObject({ x: -10, y: 0 })

  // No data for 汗: whole characters, and it says so.
  act(() => compareWith('汗'))
  expect(drawn()).toMatchObject({ x: 0, y: 0 })
  expect(screen.getByRole('status')).toHaveTextContent('找不到相同的部件')
  expect(screen.getByRole('button', { name: '整個字' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
})

it('changes the character by typing, without taking half a composition', () => {
  renderWithProviders(<Canvas />)
  act(() => compareWith('湘'))
  const input = field()
  fireEvent.change(input, { target: { value: '汗' } })
  expect(shown()).toBe('汗')
  fireEvent.change(input, { target: { value: '汗國' } })
  expect(shown()).toBe('汗')
  expect(screen.getByRole('status')).toHaveTextContent('字型裡沒有「國」')
  fireEvent.blur(input)
  expect(input).toHaveValue('汗')
  expect(screen.getByRole('status')).toBeEmptyDOMElement()

  fireEvent.input(input, { target: { value: '湘' }, isComposing: true })
  expect(shown()).toBe('汗')
  fireEvent.compositionEnd(input)
  expect(shown()).toBe('湘')
})

it('stays while walking on, but not behind itself or in another project', () => {
  renderWithProviders(<Canvas />)
  act(() => compareWith('湘'))
  act(() => edit('汗'))
  expect(drawn()).toBeDefined()
  act(() => edit('湘'))
  expect(drawn()).toBeUndefined()
  expect(screen.getByRole('status')).toHaveTextContent('正在編輯的就是這個字')
  // What was offered for the last glyph is not offered for this one.
  act(() => stepComparison(1))
  expect(shown()).toBe('湘')
  act(() => edit('湖'))
  expect(drawn()).toBeDefined()

  act(() => useStore.setState({ projectId: 'q' }))
  expect(useCompareStore.getState().isOpen).toBe(false)
  expect(drawn()).toBeUndefined()
})

it('draws the master shown, also between masters, never a backup', () => {
  const masters = (character: string, light: number, bold: number) =>
    glyph(
      character,
      [
        layer('backup', [rect(1, 1, 2, 2)], {
          type: 'backup',
          associatedMasterId: 'l',
        }),
        layer('l', [rect(light, 0, 200, 100)]),
        layer('b', [rect(bold, 0, 200, 100)]),
      ],
      { activeLayerId: 'backup' }
    )
  load([masters('湖', 0, 0), masters('湘', 10, 50)], {
    axes: {
      axes: [
        {
          name: 'Weight',
          tag: 'wght',
          label: 'Weight',
          minValue: 0,
          defaultValue: 0,
          maxValue: 100,
        },
      ],
      mappings: [],
    },
    sources: {
      l: { id: 'l', name: 'l', location: { Weight: 0 } },
      b: { id: 'b', name: 'b', location: { Weight: 100 } },
    },
  })
  renderWithProviders(<Canvas />)
  act(() => compareWith('湘'))
  act(() => useStore.getState().setEditLocation({ Weight: 0 }))
  expect(drawn()!.fills[0]!.d).toMatch(/^M\s?10[ ,]/)
  act(() => useStore.getState().setEditLocation({ Weight: 100 }))
  expect(drawn()!.fills[0]!.d).toMatch(/^M\s?50[ ,]/)
  act(() => useStore.getState().setEditLocation({ Weight: 50 }))
  expect(drawn()!.fills[0]!.d).toMatch(/^M\s?30[ ,]/)
})

it('draws components and leaves open contours unfilled', () => {
  load([
    glyph('湖', [layer('m', own(55))]),
    glyph('汗', [
      layer('m', [rect(500, 0, 600, 100, false)], {
        componentRefs: [
          {
            id: 'c',
            glyphId: 'a',
            x: 30,
            y: 0,
            scaleX: 2,
            scaleY: 1,
            rotation: 0,
          },
        ],
      }),
    ]),
    glyph('a', [layer('m', [rect(10, 0, 20, 10)])]),
  ])
  renderWithProviders(<Canvas />)
  act(() => compareWith('汗'))
  expect(drawn()!.fills[0]!.d).toMatch(/^M\s?50[ ,]/)
  expect(drawn()!.fills[0]!.d).not.toContain('500')
  expect(drawn()!.outline.d).toContain('500')
})

it('does not follow edits behind a character made of components', async () => {
  const ref = (glyphId: string) => ({
    id: glyphId,
    glyphId,
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
  })
  load([
    glyph('湖', [layer('m', own(55))]),
    glyph('湘', [layer('m', [], { componentRefs: [ref('a'), ref('b')] })]),
    glyph('a', [layer('m', [own(75)[0]!])]),
    glyph('b', [layer('m', [own(75)[1]!])]),
  ])
  renderWithProviders(<Canvas />)
  act(() => compareWith('湘'))
  fireEvent.click(await screen.findByRole('button', { name: '對齊部件「氵」' }))
  const before = drawn()
  expect(before).toMatchObject({ x: -20, y: 0 })
  act(() =>
    useStore
      .getState()
      .updateNodePositions('湖', [
        { pathId: '55,-30', nodeId: '55,-30,0', newPos: { x: -60, y: -30 } },
      ])
  )
  // Not even built again.
  expect(drawn()).toBe(before)
})

it('shows one font at a time, and the eye of the other one changes over', async () => {
  const user = userEvent.setup()
  useStore.setState({ referenceFontName: 'Ref', referenceFontVisible: true })
  renderWithProviders(
    <>
      <Canvas />
      <LayerListCard
        glyphId="湖"
        layers={[]}
        activeLayerId={null}
        onSelectLayer={() => {}}
      />
    </>
  )
  const eye = () =>
    screen.getByText(/參考字 · Ref/).parentElement!.querySelector('button')!
  const shownEye = eye().innerHTML
  act(() => compareWith('湘'))
  expect(eye().innerHTML).not.toBe(shownEye)
  await user.click(eye())
  expect(eye().innerHTML).toBe(shownEye)
  expect(useCompareStore.getState().isOpen).toBe(false)
  expect(useStore.getState().referenceFontVisible).toBe(true)
})

it('loads the outlines of a character that is not in memory', async () => {
  const full = glyph('湘', [layer('m', own(75))])
  const lazy = { ...full, layers: undefined, hasDrawableContent: true }
  load([glyph('湖', [layer('m', own(55))]), lazy as never])
  vi.mocked(loadProjectGlyphGeometryClosure).mockResolvedValueOnce([full])
  renderWithProviders(<Canvas />)
  act(() => compareWith('湘'))
  await waitFor(() => expect(drawn()).toBeDefined())
  expect(loadProjectGlyphGeometryClosure).toHaveBeenCalledTimes(1)
  expect(useStore.temporal.getState().pastStates).toHaveLength(0)
  act(() => closeComparison())
})

it('keeps a character that was typed, also when it is not offered', () => {
  offer(['湘'])
  renderWithProviders(<Canvas />)
  act(() => compareWith('汗'))
  act(() => closeComparison())
  act(() => openComparison())
  expect(shown()).toBe('汗')
  act(() => closeComparison())
  act(() => edit('汗'))
  act(() => offer(['湘'], '汗'))
  act(() => openComparison())
  expect(shown()).toBe('湘')
})

it('does not move when its outlines were dropped and come back', async () => {
  renderWithProviders(<Canvas />)
  act(() => compareWith('湘'))
  fireEvent.click(await screen.findByRole('button', { name: '對齊部件「氵」' }))
  expect(drawn()).toMatchObject({ x: -20 })
  const full = useStore.getState().fontData!.glyphs['湘']!
  const setGlyph = (item: GlyphData) =>
    useStore.setState(({ fontData }) => ({
      fontData: {
        ...fontData!,
        glyphs: { ...fontData!.glyphs, [item.id]: item },
      },
    }))
  act(() =>
    setGlyph({ ...full, layers: undefined, hasDrawableContent: true } as never)
  )
  expect(drawn()).toBeUndefined()
  act(() =>
    useStore.getState().updateNodePositions(
      '湖',
      useStore
        .getState()
        .fontData!.glyphs['湖']!.layers!.m!.paths[0]!.nodes.map((node) => ({
          pathId: '55,-30',
          nodeId: node.id,
          newPos: { x: node.x + 10, y: node.y },
        }))
    )
  )
  act(() => setGlyph(full))
  expect(drawn()).toMatchObject({ x: -20, y: 0 })
})

it('measures again after it was closed or showed another character', async () => {
  renderWithProviders(<Canvas />)
  act(() => compareWith('湘'))
  fireEvent.click(await screen.findByRole('button', { name: '對齊部件「氵」' }))
  expect(drawn()).toMatchObject({ x: -20 })
  const move = () =>
    useStore.getState().updateNodePositions(
      '湖',
      useStore
        .getState()
        .fontData!.glyphs['湖']!.layers!.m!.paths[0]!.nodes.map((node) => ({
          pathId: '55,-30',
          nodeId: node.id,
          newPos: { x: node.x + 10, y: node.y },
        }))
    )

  act(() => closeComparison())
  act(move)
  act(() => openComparison())
  expect(drawn()).toMatchObject({ x: -10, y: 0 })

  act(() => compareWith('汗'))
  act(move)
  act(() => compareWith('湘'))
  expect(drawn()).toMatchObject({ x: 0, y: 0 })
})

it('ends when the character is deleted', () => {
  renderWithProviders(<Canvas />)
  act(() => compareWith('湘'))
  act(() => useStore.getState().deleteGlyphs(['湘']))
  expect(drawn()).toBeUndefined()
  expect(useCompareStore.getState()).toMatchObject({
    isOpen: false,
    glyphId: null,
  })
  expect(screen.queryByRole('status')).toBeNull()
})

it('finds a character by any of its code points, whatever form is typed', () => {
  load([
    glyph('湖', [layer('m', own(55))]),
    glyph('二', [layer('m', own(75))], { unicodes: ['4E8C', '2F06'] }),
    glyph('é', [layer('m', own(65))]),
  ])
  renderWithProviders(<Canvas />)
  act(() => compareWith('é'))
  fireEvent.change(field(), { target: { value: '\u2F06' } })
  expect(shown()).toBe('二')
  fireEvent.change(field(), { target: { value: 'e\u0301' } })
  expect(shown()).toBe('é')
  fireEvent.change(field(), { target: { value: '二\u{E0100}' } })
  expect(shown()).toBe('二')
  fireEvent.change(field(), { target: { value: '國\uFE00' } })
  expect(screen.getByRole('status')).toHaveTextContent('字型裡沒有「國」')
})

it('fills a mirrored component apart from what it overlaps', () => {
  load([
    glyph('湖', [layer('m', own(55))]),
    glyph('汗', [
      layer('m', [rect(0, 0, 200, 100)], {
        componentRefs: [
          {
            id: 'c',
            glyphId: 'a',
            x: 150,
            y: 0,
            scaleX: -1,
            scaleY: 1,
            rotation: 0,
          },
        ],
      }),
    ]),
    glyph('a', [layer('m', [rect(10, 0, 100, 100)])]),
  ])
  renderWithProviders(<Canvas />)
  act(() => compareWith('汗'))
  expect(drawn()!.fills).toHaveLength(2)
})

it('knows how high the bars above it are', () => {
  const height = vi
    .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
    .mockReturnValue(114)
  renderWithProviders(
    <div data-testid="canvas">
      <CanvasTopBars>two rows</CanvasTopBars>
    </div>
  )
  height.mockRestore()
  const { style } = screen.getByTestId('canvas')
  expect(style.getPropertyValue(TOP_BARS_HEIGHT)).toBe('114px')
})
