// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))
const loadGeometry = vi.hoisted(() => vi.fn())
vi.mock('@/lib/project/projectRepository', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadProjectGlyphGeometryClosure: loadGeometry,
}))

import { activeLayer, type GlyphData, type PathData } from '@/domain'
import { stepHistory } from '@/features/common/stepHistory'
import { CanvasResizeOptions } from '@/features/editor/resize/StrokeWeightSwitch'
import { measurePartWeight } from '@/lib/components/partWeight/changePartWeight'
import { listPoints, makePath, on } from '@/lib/curves/testOutlines'
import { drawStroke } from '@/lib/strokes/reshapeStroke'
import { readStroke, type Stroke } from '@/lib/strokes/stroke'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

// 日 with upright strokes of `x` and level ones of `y`.
const sun = (x: number, y: number, left = 100): PathData[] => {
  const box = (
    id: string,
    [x0, y0, x1, y1]: [number, number, number, number],
    isHole = false
  ) => {
    const nodes = [on(x0, y0), on(x1, y0), on(x1, y1), on(x0, y1)]
    return makePath(isHole ? nodes.reverse() : nodes, true, id)
  }
  const [inner, right] = [left + x, left + 400 - x]
  return [
    box(`outer${left}`, [left, 0, left + 400, 700]),
    box(`lower${left}`, [inner, y, right, 350 - y / 2], true),
    box(`upper${left}`, [inner, 350 + y / 2, right, 700 - y], true),
  ]
}

const BAR: Stroke = {
  line: [
    { kind: 'oncurve', x: 600, y: 300 },
    { kind: 'oncurve', x: 900, y: 300 },
  ],
  weight: { x: 60, y: 40 },
  cut: 'square',
  startWeight: 100,
  endWeight: 100,
}
const liveBar = (id: string, y: number, weight = BAR.weight): PathData =>
  drawStroke(
    { id, closed: true, nodes: [] },
    { ...BAR, weight, line: BAR.line.map((node) => ({ ...node, y })) },
    'cubic'
  )!

const makeLayer = (id: string, paths: PathData[]) => ({
  id,
  name: id,
  type: 'master' as const,
  associatedMasterId: id,
  paths,
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 1000, lsb: 0, rsb: 0 },
})

const makeGlyph = (
  id: string,
  regular: PathData[],
  bold: PathData[]
): GlyphData => ({
  id,
  name: id,
  unicodes: [id.codePointAt(0)!.toString(16)],
  activeLayerId: 'regular',
  layerOrder: ['regular', 'bold'],
  layers: {
    regular: makeLayer('regular', regular),
    bold: makeLayer('bold', bold),
  },
})

let projects = 0
const FINISHED = [...'一二三四五']
const open = (
  { paths = sun(60, 40), bold = sun(90, 60), finished = FINISHED } = {},
  weights = [80, 50] as const
) => {
  const glyphs = [
    makeGlyph('日', paths, bold),
    ...finished.map((id) => makeGlyph(id, sun(...weights), sun(120, 80))),
  ]
  loadGeometry.mockImplementation((_: string, ids: string[]) =>
    Promise.resolve(glyphs.filter(({ id }) => ids.includes(id)))
  )
  const source = (id: string) => ({
    id,
    name: id,
    location: {},
    isDefault: id === 'regular',
  })
  useStore.getState().loadProjectState(`weight-${(projects += 1)}`, 'P', {
    unitsPerEm: 1000,
    sources: { regular: source('regular'), bold: source('bold') },
    glyphs: Object.fromEntries(glyphs.map((glyph) => [glyph.id, glyph])),
  } as never)
  useStore.getState().setSelectedGlyphId('日')
  useStore.temporal.getState().clear()
}

const glyphNow = () => useStore.getState().fontData!.glyphs['日']!
const pathsNow = () => activeLayer(glyphNow()).paths
const weightNow = () => {
  const { x, y } = measurePartWeight(pathsNow())!
  return [x, y]
}
const steps = () => useStore.temporal.getState().pastStates.length
const preview = () => useStore.getState().outlinePreview
const select = (paths = pathsNow()) =>
  act(() =>
    useStore
      .getState()
      .setSelectedNodeIds(
        paths.flatMap(({ id, nodes }) =>
          nodes.map((node) => `${id}:${node.id}`)
        )
      )
  )

function Bar() {
  return (
    <CanvasResizeOptions
      glyph={useStore((state) => state.fontData!.glyphs['日']!)}
    />
  )
}

const field = (name: RegExp) =>
  screen.getByRole<HTMLInputElement>('textbox', { name })
const upright = () => field(/upright|vertical|直/i)
const level = () => field(/level|horizontal|橫/i)
const type = (input: HTMLInputElement, value: string) =>
  fireEvent.change(input, { target: { value } })
const findMatch = () => screen.findByRole('button', { name: /Match|配合/ })

beforeEach(() => open())
afterEach(() => {
  cleanup()
  useStore.getState().closeProjectState()
})

describe('the fields', () => {
  it('show the change at once and set it in one step', () => {
    renderWithProviders(<Bar />)
    select()
    expect([upright().value, level().value]).toEqual(['60', '40'])
    const before = pathsNow()
    upright().focus()
    type(upright(), '7')
    type(upright(), '75')
    expect(measurePartWeight(preview()!.paths)).toMatchObject({ x: 75, y: 40 })
    expect(pathsNow()).toBe(before)
    expect(steps()).toBe(0)

    fireEvent.keyDown(upright(), { key: 'Enter' })
    expect(preview()).toBeNull()
    expect(weightNow()).toEqual([75, 40])
    expect(steps()).toBe(1)
    act(() => stepHistory('undo'))
    expect(pathsNow()).toEqual(before)
  })

  it('come back to the very same points, one after the other', () => {
    renderWithProviders(<Bar />)
    select()
    const before = pathsNow().map(listPoints)
    const set = (input: HTMLInputElement, value: string) => {
      input.focus()
      type(input, value)
      fireEvent.keyDown(input, { key: 'Enter' })
    }
    set(upright(), '71')
    set(level(), '53')
    expect(weightNow()).toEqual([71, 53])
    set(upright(), '60')
    set(level(), '40')
    expect(pathsNow().map(listPoints)).toEqual(before)
  })

  it('are left by Escape without a change, and undo drops what is shown', () => {
    renderWithProviders(<Bar />)
    select()
    const before = pathsNow()
    upright().focus()
    type(upright(), '80')
    fireEvent.keyDown(upright(), { key: 'Escape' })
    expect(preview()).toBeNull()
    expect(upright().value).toBe('60')
    type(upright(), '80')
    fireEvent.keyDown(upright(), { key: 'z', metaKey: true })
    expect(preview()).toBeNull()
    upright().blur()
    expect(pathsNow()).toBe(before)
    expect(steps()).toBe(0)
  })

  it('change with the arrow keys and are set on leaving', () => {
    renderWithProviders(<Bar />)
    select()
    level().focus()
    fireEvent.keyDown(level(), { key: 'ArrowUp' })
    fireEvent.keyDown(level(), { key: 'ArrowUp', shiftKey: true })
    expect(level().value).toBe('51')
    level().blur()
    expect(weightNow()).toEqual([60, 51])
    expect(steps()).toBe(1)
  })

  it('drop what is shown when something else is selected', () => {
    open({ paths: [...sun(60, 40), ...sun(60, 40, 550)] })
    renderWithProviders(<Bar />)
    select(pathsNow().slice(0, 3))
    type(upright(), '80')
    expect(preview()).not.toBeNull()
    select(pathsNow().slice(3))
    expect(preview()).toBeNull()
    expect(upright().value).toBe('60')
    expect(steps()).toBe(0)
  })

  it('refuse a weight without room and say so', () => {
    renderWithProviders(<Bar />)
    select()
    const before = pathsNow()
    upright().focus()
    type(upright(), '390')
    expect(screen.getByRole('status')).toHaveTextContent(/merge|糊/)
    expect(preview()).toBeNull()
    fireEvent.keyDown(upright(), { key: 'Enter' })
    expect(upright().value).toBe('60')
    expect(screen.getByRole('status')).toHaveTextContent(/merge|糊/)
    expect(pathsNow()).toBe(before)
    expect(steps()).toBe(0)
  })

  it('take the holes along when only the outside is selected', () => {
    renderWithProviders(<Bar />)
    select(pathsNow().slice(0, 1))
    expect(upright().value).toBe('60')
  })

  it('are hidden for a part of a contour', () => {
    renderWithProviders(<Bar />)
    const [outer] = pathsNow()
    select([{ ...outer!, nodes: outer!.nodes.slice(0, 2) }])
    expect(screen.queryByRole('textbox')).toBeNull()
  })
})

describe('the button', () => {
  it('gives the weight of the font in this master only', async () => {
    renderWithProviders(<Bar />)
    select()
    const bold = glyphNow().layers!.bold!.paths
    fireEvent.click(await findMatch())
    expect(weightNow()).toEqual([80, 50])
    expect(glyphNow().layers!.bold!.paths).toBe(bold)
    expect(steps()).toBe(1)
    expect(screen.queryByRole('button', { name: /Match|配合/ })).toBeNull()
  })

  it('takes the place of a weight that is being typed', async () => {
    renderWithProviders(<Bar />)
    select()
    const button = await findMatch()
    upright().focus()
    type(upright(), '70')
    fireEvent.click(button)
    expect([upright().value, level().value]).toEqual(['80', '50'])
    expect(weightNow()).toEqual([80, 50])
    expect(preview()).toBeNull()
    expect(steps()).toBe(1)
  })

  it('goes as far as there is room and stays there', async () => {
    // The counters are only 80 wide.
    const narrow = sun(60, 40).map((path) => ({
      ...path,
      nodes: path.nodes.map((node) => ({
        ...node,
        x: node.x > 300 ? node.x - 200 : node.x,
      })),
    }))
    open({ paths: narrow }, [120, 50])
    renderWithProviders(<Bar />)
    select()
    fireEvent.click(await findMatch())
    const [x] = weightNow()
    expect(x).toBeGreaterThan(85)
    expect(x).toBeLessThan(100)
    expect(screen.getByRole('status')).toHaveTextContent(/stops|先調到/)
    expect(steps()).toBe(1)
    const after = pathsNow()
    fireEvent.click(await findMatch())
    expect(pathsNow()).toBe(after)
    expect(steps()).toBe(1)
  })

  it('takes the other strokes while the font is nearly empty', async () => {
    open({ paths: [...sun(60, 40), ...sun(90, 60, 550)], finished: [] })
    renderWithProviders(<Bar />)
    select(pathsNow().slice(0, 3))
    fireEvent.click(await findMatch())
    expect(measurePartWeight(pathsNow().slice(0, 3))).toMatchObject({
      x: 90,
      y: 60,
    })
    expect(steps()).toBe(1)
  })

  it('works on live strokes, which stay live and in their box', async () => {
    const bars = (weight = BAR.weight) =>
      ['one', 'two', 'three'].map((id, index) =>
        liveBar(id, 100 + 200 * index, weight)
      )
    open({ paths: bars(), bold: bars({ x: 90, y: 70 }) })
    renderWithProviders(<Bar />)
    select()
    // The other bar has their numbers already.
    expect(screen.queryByRole('textbox')).toBeNull()
    fireEvent.click(await findMatch())
    const after = pathsNow()
    expect(after.map((path) => readStroke(path)!.weight.y)).toEqual([
      50, 50, 50,
    ])
    const ys = after.flatMap(({ nodes }) => nodes.map(({ y }) => y))
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([80, 520])
    glyphNow().layers!.bold!.paths.forEach((path, index) => {
      expect(readStroke(path)!.weight).toEqual({ x: 90, y: 70 })
      expect(path.nodes).toHaveLength(after[index]!.nodes.length)
    })
    expect(steps()).toBe(1)
  })
})
