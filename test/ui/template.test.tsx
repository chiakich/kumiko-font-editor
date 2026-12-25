// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { buildReferenceCharPath } = vi.hoisted(() => ({
  buildReferenceCharPath: vi.fn(),
}))
vi.mock('paper/dist/paper-core', () => ({ default: {} }))
vi.mock('@/lib/referenceFont/referenceFontStore', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  buildReferenceCharPath,
}))
vi.mock('@/lib/referenceFont/referenceFontPersistence', async (original) => ({
  ...(await original<object>()),
  loadReferenceFontRecord: async () => undefined,
}))
vi.mock('@/lib/project/projectRepository', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadProjectGlyphGeometryClosure: async () => [],
}))

import { stepHistory } from '@/features/common/stepHistory'
import { CanvasWorkspace } from '@/features/editor/canvas/CanvasWorkspace'
import {
  closeComparison,
  compareWith,
  useCompareStore,
} from '@/features/editor/compare/compareStore'
import { useTemplateStore } from '@/features/editor/template/templateStore'
import { useUnfinishedStore } from '@/features/common/unfinished/unfinishedStore'
import { useTracingImageStore } from '@/features/editor/tracingImage/tracingImageStore'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const nothing = () => {}
vi.stubGlobal(
  'Path2D',
  class {
    constructor() {
      return new Proxy(this, { get: () => nothing })
    }
  }
)

// Of the last frame.
let texts: Array<{ text: string; color: unknown }> = []
const context: Record<PropertyKey, unknown> = {
  measureText: () => ({ width: 1 }),
  clearRect: () => {
    texts = []
  },
  fillText: (text: string) => texts.push({ text, color: context.fillStyle }),
}
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
  new Proxy(context, {
    get: (target, key) => (key in target ? target[key] : nothing),
  }) as never
)

const FULL = 'rgba(102, 112, 100, 0.2)'
const FAINT = 'rgba(102, 112, 100, 0.12)'

const triangle = (id: string) => ({
  id,
  closed: true,
  nodes: [0, 100, 50].map((x, index) => ({
    id: `${id}${index}`,
    x,
    y: index * 50,
    kind: 'oncurve' as const,
    segmentType: 'line' as const,
  })),
})
const layer = (id: string, isDrawn: boolean, extra = {}) => ({
  id,
  name: id,
  type: 'master',
  associatedMasterId: id,
  paths: isDrawn ? [triangle(id)] : [],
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
) => ({
  id: character,
  name: character,
  unicodes: [character.codePointAt(0)!.toString(16)],
  activeLayerId: layers[0]!.id,
  layerOrder: layers.map(({ id }) => id),
  layers: Object.fromEntries(layers.map((item) => [item.id, item])),
  ...extra,
})

const edit = (id: string) =>
  act(() =>
    useStore.setState({
      selectedGlyphId: id,
      selectedNodeIds: [],
      editorGlyphIds: [id],
      editorActiveGlyphIndex: 0,
    })
  )
const draw = (character: string) =>
  act(() =>
    useStore.getState().addStroke(character, {
      line: [
        { kind: 'oncurve', x: 100, y: 300 },
        { kind: 'oncurve', x: 800, y: 300 },
      ],
      weight: { x: 80, y: 60 },
      cut: 'square',
      startWeight: 100,
      endWeight: 100,
    })
  )
// The colour it is drawn in, undefined for nothing.
const readTemplate = async (character: string) => {
  await act(() => new Promise((resolve) => setTimeout(resolve, 40)))
  return texts.find(({ text }) => text === character)?.color
}
const button = () => screen.getByRole('button', { name: '參考字' })
const isOn = () => button().getAttribute('aria-pressed') === 'true'

beforeEach(async () => {
  buildReferenceCharPath.mockReset()
  useStore.getState().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphs: {
      矛: glyph('矛', [layer('L', false)]),
      丫: glyph('丫', [layer('L', false)]),
      木: glyph('木', [layer('L', true)]),
      林: glyph('林', [
        layer('L', false, {
          componentRefs: [
            {
              id: 'c',
              glyphId: '木',
              x: 0,
              y: 0,
              scaleX: 1,
              scaleY: 1,
              rotation: 0,
            },
          ],
        }),
      ]),
    },
  } as never)
  edit('矛')
  useStore.temporal.getState().clear()
  renderWithProviders(<CanvasWorkspace />)
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
})
afterEach(() => {
  cleanup()
  useCompareStore.setState({ isOpen: false, glyphId: null, offered: null })
  useTemplateStore.setState(useTemplateStore.getInitialState(), true)
  useTracingImageStore.setState(useTracingImageStore.getInitialState(), true)
  useStore.setState({ referenceFontName: null, referenceFontVisible: false })
  useStore.getState().closeProjectState()
})

describe('a character that is drawn from nothing', () => {
  it('has its template until another one is opened', async () => {
    expect(await readTemplate('矛')).toBe(FULL)
    expect(isOn()).toBe(true)
    draw('矛')
    draw('矛')
    expect(await readTemplate('矛')).toBe(FAINT)
    expect(isOn()).toBe(true)
    edit('木')
    edit('矛')
    expect(await readTemplate('矛')).toBeUndefined()
    expect(isOn()).toBe(false)
  })

  it('has it in full again after an undo back to nothing', async () => {
    draw('矛')
    act(() => stepHistory('undo'))
    expect(await readTemplate('矛')).toBe(FULL)
    act(() => stepHistory('redo'))
    expect(await readTemplate('矛')).toBe(FAINT)
  })

  it('has it faint behind the whole character that is offered', async () => {
    const preview = { added: [triangle('a')], removed: [] }
    const { setPartReplacementPreview } = useStore.getState()
    act(() => setPartReplacementPreview(preview))
    expect(await readTemplate('矛')).toBe(FULL)
    act(() => setPartReplacementPreview({ ...preview, isWhole: true }))
    expect(await readTemplate('矛')).toBe(FAINT)
    expect(isOn()).toBe(true)
    // Whoever draws it by hand does not see the offer.
    act(() =>
      setPartReplacementPreview({
        ...preview,
        isWhole: true,
        isSuggested: true,
      })
    )
    fireEvent.click(screen.getByRole('button', { name: /^筆刷/ }))
    expect(await readTemplate('矛')).toBe(FULL)
    act(() => setPartReplacementPreview(null))
    expect(await readTemplate('矛')).toBe(FULL)
  })

  it('keeps it in the hand tool, as the switch says', async () => {
    draw('矛')
    fireEvent.click(screen.getByRole('button', { name: /平移/ }))
    expect(await readTemplate('矛')).toBe(FAINT)
  })
})

describe('a character that was begun before', () => {
  const mark = (
    lacks: { layerId: string; masterId: null; parts: string[] }[]
  ) =>
    act(() =>
      useUnfinishedStore.setState({
        projectId: 'p',
        glyphs: { 木: { begun: {}, lacks } },
      })
    )
  afterEach(() => useUnfinishedStore.setState({ projectId: null, glyphs: {} }))

  it('has its template again while it is not finished', async () => {
    edit('木')
    expect(await readTemplate('木')).toBeUndefined()
    // The marks are read after the project.
    mark([{ layerId: 'L', masterId: null, parts: ['人'] }])
    expect(await readTemplate('木')).toBe(FAINT)
    // Like any other, it keeps it until another one is opened.
    mark([])
    draw('木')
    expect(await readTemplate('木')).toBe(FAINT)
    edit('矛')
    edit('木')
    expect(await readTemplate('木')).toBeUndefined()
  })

  it('has none where only another master lacks something', async () => {
    mark([{ layerId: 'other', masterId: null, parts: ['人'] }])
    edit('木')
    expect(await readTemplate('木')).toBeUndefined()
  })
})

describe('a finished character', () => {
  it.each(['木', '林'])('has none: %s', async (character) => {
    edit(character)
    expect(await readTemplate(character)).toBeUndefined()
    expect(isOn()).toBe(false)
  })

  it('has it only while it is drawn anew', async () => {
    edit('木')
    act(() =>
      useStore.getState().deleteSelectedNodes('木', ['L:L0', 'L:L1', 'L:L2'])
    )
    expect(await readTemplate('木')).toBe(FULL)
    draw('木')
    expect(await readTemplate('木')).toBe(FAINT)
    act(() => stepHistory('undo'))
    act(() => stepHistory('undo'))
    expect(await readTemplate('木')).toBeUndefined()
  })

  it('has it when asked, and the next one does not', async () => {
    edit('木')
    fireEvent.click(button())
    expect(isOn()).toBe(true)
    expect(await readTemplate('木')).toBe(FAINT)
    edit('林')
    expect(isOn()).toBe(false)
    expect(await readTemplate('林')).toBeUndefined()
  })
})

describe('the switch', () => {
  it('takes it away for the following characters too', async () => {
    fireEvent.click(button())
    expect(isOn()).toBe(false)
    expect(await readTemplate('矛')).toBeUndefined()
    edit('丫')
    expect(await readTemplate('丫')).toBeUndefined()
    fireEvent.click(button())
    expect(isOn()).toBe(true)
    expect(await readTemplate('丫')).toBe(FULL)
  })

  it('offers the font settings beside it, also when it is off', () => {
    const settings = () => screen.getByRole('button', { name: '設定參考字體' })
    expect(settings()).toBeInTheDocument()
    edit('木')
    expect(isOn()).toBe(false)
    expect(settings()).toBeInTheDocument()
  })

  it('is off while another character or a drawing is behind', async () => {
    draw('矛')
    act(() => compareWith('木'))
    expect(isOn()).toBe(false)
    expect(await readTemplate('矛')).toBeUndefined()
    fireEvent.click(button())
    expect(useCompareStore.getState().isOpen).toBe(false)
    expect(isOn()).toBe(true)
    act(() =>
      useTracingImageStore.setState({ record: {} as never, isVisible: true })
    )
    // It was asked for by hand.
    expect(isOn()).toBe(true)
    act(() => useTemplateStore.setState({ askedFor: null }))
    expect(isOn()).toBe(false)
    expect(await readTemplate('矛')).toBeUndefined()
    act(() => closeComparison())
  })

  it('leaves the place to a loaded font that has the character', async () => {
    draw('矛')
    buildReferenceCharPath.mockReturnValue(new Path2D())
    act(() =>
      useStore.setState({
        referenceFontName: 'Ref',
        referenceFontVisible: true,
      })
    )
    expect(isOn()).toBe(true)
    expect(await readTemplate('矛')).toBeUndefined()
    buildReferenceCharPath.mockReturnValue(null)
    edit('丫')
    expect(await readTemplate('丫')).toBe(FULL)
    fireEvent.click(button())
    expect(isOn()).toBe(false)
    expect(await readTemplate('丫')).toBeUndefined()
  })
})
