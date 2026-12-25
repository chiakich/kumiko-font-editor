// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))
const loadGeometry = vi.hoisted(() => vi.fn())
vi.mock('@/lib/project/projectRepository', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadProjectGlyphGeometryClosure: loadGeometry,
}))

vi.mock('@/lib/glyph/glyphwikiComposition', async (importOriginal) => {
  const box = { x1: 10, y1: 10, x2: 190, y2: 100 }
  const parts = [...'日一'].map((char) => ({ char, box, variant: null }))
  return {
    ...(await importOriginal<object>()),
    getGlyphwikiCompositionMap: () =>
      Promise.resolve(new Map([...'旦旨旬'].map((char) => [char, parts]))),
    getEstimatedCompositionMap: () => Promise.resolve(new Map()),
  }
})
vi.mock('@/lib/glyph/glyphwikiVariants', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getGlyphwikiVariantMap: () => Promise.resolve(new Map()),
}))

type ChangePartWeight =
  typeof import('@/lib/components/partWeight/changePartWeight')
const changing = vi.hoisted(() => ({ fails: false }))
vi.mock(
  '@/lib/components/partWeight/changePartWeight',
  async (importOriginal) => {
    const original = await importOriginal<ChangePartWeight>()
    return {
      ...original,
      changePartWeight: (
        ...args: Parameters<typeof original.changePartWeight>
      ) => {
        if (changing.fails) throw new Error('No such point')
        return original.changePartWeight(...args)
      },
    }
  }
)

import { activeLayer, type GlyphData, type PathData } from '@/domain'
import { toaster } from '@/components/ui/toaster'
import { stepHistory } from '@/features/common/stepHistory'
import { setLockedPathIds } from '@/features/editor/locks/contourLocks'
import { useFontSample } from '@/features/editor/partWeight/fontSample'
import { MatchWeightButton } from '@/features/editor/partWeight/MatchWeightButton'
import { measureWeight } from '@/features/editor/partWeight/partWeightEdit'
import { PartWeightProvider } from '@/features/editor/partWeight/PartWeightProvider'
import { PartWeightSection } from '@/features/editor/partWeight/PartWeightSection'
import { measurePartWeight } from '@/lib/components/partWeight/readWeight'
import { listPoints, makePath, on } from '@/lib/curves/testOutlines'
import { drawStroke } from '@/lib/strokes/reshapeStroke'
import { closeOnEscape } from '@/features/editor/windows/opener'
import { PhoneNav } from '@/features/editor/windows/PhoneBars'
import {
  foldDetails,
  useWindowStore,
} from '@/features/editor/windows/windowStore'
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

const movePoints =
  (move: (point: { x: number; y: number }) => { x: number; y: number }) =>
  (paths: PathData[]): PathData[] =>
    paths.map((path) => ({
      ...path,
      nodes: path.nodes.map((node) => ({ ...node, ...move(node) })),
    }))

const BAR: Omit<Stroke, 'line'> = {
  weight: { x: 60, y: 40 },
  cut: 'square',
  startWeight: 100,
  endWeight: 100,
}
const liveStroke = (
  id: string,
  [from, to]: Array<{ x: number; y: number }>,
  weight = BAR.weight
): PathData =>
  drawStroke(
    { id, closed: true, nodes: [] },
    {
      ...BAR,
      weight,
      line: [from!, to!].map((point) => ({ kind: 'oncurve', ...point })),
    },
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
  {
    paths = sun(60, 40),
    bold = sun(90, 60),
    finished = FINISHED,
    shape = (drawn: PathData[]) => drawn,
  } = {},
  weights = [80, 50] as const
) => {
  const glyphs = [
    makeGlyph('日', paths, bold),
    ...finished.map((id) =>
      makeGlyph(id, shape(sun(...weights)), shape(sun(120, 80)))
    ),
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
    <PartWeightProvider>
      <PartWeightSection />
    </PartWeightProvider>
  )
}

const field = (name: RegExp) =>
  screen.getByRole<HTMLInputElement>('textbox', { name })
const upright = () => field(/upright|vertical|直/i)
const level = () => field(/level|horizontal|橫/i)
const type = (input: HTMLInputElement, value: string) =>
  fireEvent.change(input, { target: { value } })
const sampleNow = () => useFontSample.getState().byMaster
const queryMatch = () => screen.queryByRole('button', { name: /Match|配合/ })
const findMatch = () =>
  screen.findByRole('button', { name: /Match|配合/ }, { timeout: 5000 })
// Until the finished characters have been measured, and those with the same
// part, which nothing on the page tells of.
const settleSample = async () => {
  await waitFor(() => expect(sampleNow()).not.toBeNull(), { timeout: 5000 })
  await act(() => new Promise((done) => setTimeout(done, 250)))
}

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

  it('show the other direction as it was', () => {
    // A slope counts as a level stroke, but the width changes it as well.
    const tilt = movePoints(({ x, y }) => ({ x, y: y + Math.round(x / 5) }))
    open({ paths: tilt(sun(60, 40)) })
    renderWithProviders(<Bar />)
    select()
    const shown = level().value
    for (const value of ['50', '71', '40']) {
      upright().focus()
      type(upright(), value)
      expect(level().value).toBe(shown)
      fireEvent.keyDown(upright(), { key: 'Enter' })
      expect([upright().value, level().value]).toEqual([value, shown])
    }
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

  it('refuse a number past any stroke as one without room', () => {
    renderWithProviders(<Bar />)
    select()
    type(upright(), '70')
    type(upright(), '5000')
    expect(screen.getByRole('status')).toHaveTextContent(/merge|糊/)
    expect(preview()).toBeNull()
  })

  it('refuse a number that is too small for a stroke once it is set', () => {
    renderWithProviders(<Bar />)
    select()
    const before = pathsNow()
    for (const number of ['1', '0', '-3']) {
      upright().focus()
      type(upright(), '70')
      type(upright(), number)
      // It could be the start of a longer one.
      expect(screen.queryByText(/thinner than 2|最細是 2/)).toBeNull()
      expect(preview()).toBeNull()
      fireEvent.keyDown(upright(), { key: 'Enter' })
      expect(upright().value).toBe('60')
      expect(screen.getByRole('status')).toHaveTextContent(
        /thinner than 2|最細是 2/
      )
      type(upright(), '70')
      expect(screen.queryByText(/thinner than 2|最細是 2/)).toBeNull()
      fireEvent.keyDown(upright(), { key: 'Escape' })
    }
    expect(pathsNow()).toBe(before)
    expect(steps()).toBe(0)
  })

  it('never set an earlier number when the next one fails', () => {
    renderWithProviders(<Bar />)
    select()
    const before = pathsNow()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    upright().focus()
    type(upright(), '70')
    expect(preview()).not.toBeNull()
    changing.fails = true
    type(upright(), '75')
    changing.fails = false
    expect(log).toHaveBeenCalled()
    log.mockRestore()
    expect(preview()).toBeNull()
    fireEvent.keyDown(upright(), { key: 'Enter' })
    expect(pathsNow()).toBe(before)
    expect(steps()).toBe(0)
  })

  it('take full-width digits and leave Enter to the input method', () => {
    renderWithProviders(<Bar />)
    select()
    upright().focus()
    type(upright(), '７５')
    fireEvent.keyDown(upright(), { key: 'Enter', isComposing: true })
    expect(steps()).toBe(0)
    expect(preview()).not.toBeNull()
    fireEvent.keyDown(upright(), { key: 'Enter' })
    expect(weightNow()).toEqual([75, 40])
  })

  it('leave a change alone that came in between', () => {
    renderWithProviders(<Bar />)
    select()
    upright().focus()
    type(upright(), '75')
    const other = sun(66, 44)
    act(() => {
      // The very moment before the field is left.
      useStore.setState((state) => {
        activeLayer(state.fontData!.glyphs['日']!).paths = other
      })
      fireEvent.keyDown(upright(), { key: 'Enter' })
    })
    expect(weightNow()).toEqual([66, 44])
  })

  it('take the holes along when only the outside is selected', () => {
    renderWithProviders(<Bar />)
    select(pathsNow().slice(0, 1))
    expect(upright().value).toBe('60')
  })

  it('go up and down with a tap, each time as one step', () => {
    renderWithProviders(<Bar />)
    select()
    const press = (name: string, shiftKey = false) =>
      fireEvent.click(screen.getByRole('button', { name }), { shiftKey })
    press('直畫粗細 – 加粗')
    press('直畫粗細 – 加粗', true)
    press('橫畫粗細 – 變細')
    expect(weightNow()).toEqual([71, 39])
    expect(steps()).toBe(3)
    // From what is typed, as one change.
    upright().focus()
    type(upright(), '80')
    press('直畫粗細 – 變細')
    expect([upright().value, ...weightNow()]).toEqual(['79', 79, 39])
    expect(steps()).toBe(4)
  })

  it('keep Escape from the sheet that they are in', () => {
    const close = vi.fn()
    renderWithProviders(
      <div onKeyDown={closeOnEscape('details', close)}>
        <Bar />
      </div>
    )
    select()
    upright().focus()
    type(upright(), '80')
    fireEvent.keyDown(upright(), { key: 'Escape' })
    expect(close).not.toHaveBeenCalled()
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
  it('stays away from a part that fits about, and says so when close', async () => {
    open({ paths: sun(72, 44) })
    renderWithProviders(<Bar />)
    select()
    await settleSample()
    expect(queryMatch()).toBeNull()
    cleanup()
    open({ paths: sun(77, 48) })
    renderWithProviders(<Bar />)
    select()
    await settleSample()
    expect(queryMatch()).toBeNull()
    expect(screen.getByText(/About as|差不多粗/)).toBeVisible()
    // Not next to another number.
    type(upright(), '100')
    expect(screen.queryByText(/About as|差不多粗/)).toBeNull()
  })

  it('goes by the same part in other characters before the density', async () => {
    const heavy = [...'一二三四五六七八九']
    const light = [...'旦旨旬']
    const openWith = (weight: [number, number]) => {
      open({ finished: heavy })
      const { glyphs } = useStore.getState().fontData!
      const others = light.map((id) => makeGlyph(id, sun(...weight), []))
      const all = [...Object.values(glyphs), ...others]
      act(() =>
        useStore.setState((state) => {
          others.forEach((glyph) => (state.fontData!.glyphs[glyph.id] = glyph))
        })
      )
      loadGeometry.mockImplementation((_: string, ids: string[]) =>
        Promise.resolve(all.filter(({ id }) => ids.includes(id)))
      )
      renderWithProviders(<Bar />)
      select()
    }
    openWith([61, 41])
    await settleSample()
    expect(queryMatch()).toBeNull()
    expect(screen.getByText(/About as|差不多粗/)).toBeVisible()
    cleanup()
    openWith([90, 60])
    expect(await findMatch()).toHaveTextContent(/90.*60/)
  })

  it('stays away where finished characters differ as much', async () => {
    let drawn = 0
    // Each character has two masters.
    const shape = () => {
      const by = [1, 0.7, 1.4][Math.floor(drawn++ / 2) % 3]!
      return sun(80 * by, 50 * by)
    }
    open({ finished: [...'一二三四五六七八九'], shape })
    renderWithProviders(<Bar />)
    select()
    await settleSample()
    expect(upright().value).toBe('60')
    expect(queryMatch()).toBeNull()
  })

  it('is not there for a stroke on its own', async () => {
    const [outer] = sun(60, 40)
    const thin = movePoints(({ x, y }) => ({ x: x > 300 ? 160 : x, y }))([
      outer!,
    ])
    open({ paths: [...sun(80, 50, 300), ...thin] })
    renderWithProviders(<Bar />)
    select(pathsNow().slice(3))
    await settleSample()
    expect(upright().value).toBe('60')
    expect(queryMatch()).toBeNull()
  })

  it('counts changes that are not saved yet, and measures only those', async () => {
    renderWithProviders(<Bar />)
    const redraw = (id: string, weight: number) =>
      act(() =>
        useStore.setState((state) => {
          activeLayer(state.fontData!.glyphs[id]!).paths = sun(weight, 50)
        })
      )
    redraw('一', 90)
    select()
    await settleSample()
    const sampled = () =>
      Object.fromEntries(
        sampleNow()!.regular!.map(({ glyphId, weight }) => [glyphId, weight.x])
      )
    expect(sampled()).toMatchObject({ 一: 90, 二: 80 })
    loadGeometry.mockClear()
    act(() => useStore.getState().setSelectedNodeIds([]))
    redraw('二', 95)
    select()
    await waitFor(() => expect(sampled()).toMatchObject({ 一: 90, 二: 95 }))
    expect(loadGeometry.mock.calls.map(([, ids]) => ids)).toEqual([['二']])
  })

  it('counts what components draw, in the font and in the character', async () => {
    const compose = (id: string, x = 0) =>
      useStore.setState((state) => {
        const layer = activeLayer(state.fontData!.glyphs[id]!)
        if (id !== '日') layer.paths = []
        layer.componentRefs = [
          {
            id: `c${id}`,
            glyphId: '五',
            x,
            y: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
          },
        ]
      })
    open({ paths: sun(56, 36) })
    act(() => [...'一二三四'].forEach((id) => compose(id)))
    renderWithProviders(<Bar />)
    select()
    await settleSample()
    expect(sampleNow()!.regular).toHaveLength(6)
    expect(await findMatch()).toHaveTextContent(/配合字型.*80/)
    // With a component far away it is more open than any of them, so only that
    // is left to compare with.
    act(() => compose('日', 3000))
    expect(queryMatch()).toHaveTextContent(/配合這個字.*80/)
  })

  it('does not count the character itself', async () => {
    // With it there would be four.
    open({ finished: ['一', '二', '三'] })
    renderWithProviders(<Bar />)
    select()
    await settleSample()
    expect(sampleNow()!.regular).toHaveLength(4)
    expect(queryMatch()).toBeNull()
  })

  it('takes the weight of the master that is open', async () => {
    renderWithProviders(<Bar />)
    act(() =>
      useStore.setState((state) => {
        const glyph = state.fontData!.glyphs['日']!
        state.fontData!.glyphs['日'] = { ...glyph, activeLayerId: 'bold' }
      })
    )
    select()
    expect(upright().value).toBe('90')
    fireEvent.click(await findMatch())
    expect(weightNow()).toEqual([120, 80])
  })

  it('has no weight of the font for a layer between masters', async () => {
    renderWithProviders(<Bar />)
    act(() =>
      useStore.setState((state) => {
        activeLayer(state.fontData!.glyphs['日']!).braceLocation = {
          wght: 500,
        }
      })
    )
    select()
    await settleSample()
    expect(upright().value).toBe('60')
    expect(queryMatch()).toBeNull()
  })

  it('gives the weight of the font in this master only', async () => {
    renderWithProviders(<Bar />)
    select()
    const bold = glyphNow().layers!.bold!.paths
    fireEvent.click(await findMatch())
    expect(weightNow()).toEqual([80, 50])
    expect(glyphNow().layers!.bold!.paths).toBe(bold)
    expect(steps()).toBe(1)
    expect(queryMatch()).toBeNull()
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
    // The counters are only 60 wide.
    const narrowBy = (by: number) =>
      movePoints(({ x, y }) => ({ x: x > 300 ? x - by : x, y }))
    const paths = narrowBy(220)(sun(60, 40))
    open({ paths, shape: narrowBy(170) }, [92, 50])
    renderWithProviders(<Bar />)
    select()
    fireEvent.click(await findMatch())
    const [x] = weightNow()
    expect(x).toBeGreaterThan(70)
    expect(x).toBeLessThan(90)
    expect(screen.getByRole('status')).toHaveTextContent(/stops|先調到/)
    expect(steps()).toBe(1)
    // As good as it gets, so there is nothing more to offer.
    expect(queryMatch()).toBeNull()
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
    const bars = (weight = BAR.weight) => [
      ...['one', 'two', 'three'].map((id, index) => {
        const y = 100 + 300 * index
        const ends = [
          { x: 600, y },
          { x: 1000, y },
        ]
        return liveStroke(id, ends, weight)
      }),
      liveStroke(
        'upright',
        [
          { x: 750, y: 700 },
          { x: 750, y: 100 },
        ],
        weight
      ),
    ]
    open({ paths: bars(), bold: bars({ x: 90, y: 70 }) })
    renderWithProviders(<Bar />)
    select()
    // The other bar has their numbers already.
    expect(screen.queryByRole('textbox')).toBeNull()
    fireEvent.click(await findMatch())
    const after = pathsNow()
    for (const path of after) {
      expect(readStroke(path)!.weight).toEqual({ x: 80, y: 50 })
    }
    const ys = after.flatMap(({ nodes }) => nodes.map(({ y }) => y))
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([80, 720])
    glyphNow().layers!.bold!.paths.forEach((path, index) => {
      expect(readStroke(path)!.weight).toEqual({ x: 90, y: 70 })
      expect(path.nodes).toHaveLength(after[index]!.nodes.length)
    })
    expect(steps()).toBe(1)
  })
})

it('measures a part once, wherever it is moved to', () => {
  const paths = sun(60, 40)
  const moved = movePoints(({ x, y }) => ({ x: x + 7, y: y - 3 }))(paths)
  expect(measureWeight(moved)).toBe(measureWeight(paths))
  expect(measureWeight(sun(61, 40))).not.toBe(measureWeight(paths))
})

describe('the button in the bar', () => {
  const both = (
    <PartWeightProvider>
      <MatchWeightButton />
      <PartWeightSection />
    </PartWeightProvider>
  )
  const findBoth = () =>
    screen.findAllByRole('button', { name: /配合/ }, { timeout: 5000 })

  it('shares its change with the fields', async () => {
    renderWithProviders(both)
    select()
    fireEvent.click((await findBoth())[0]!)
    expect([upright().value, level().value]).toEqual(['80', '50'])
    upright().focus()
    type(upright(), '60')
    fireEvent.keyDown(upright(), { key: 'Enter' })
    expect(weightNow()).toEqual([60, 50])
    expect(steps()).toBe(2)
  })

  it('tells how far it went where the fields are folded away', async () => {
    const create = vi.spyOn(toaster, 'create').mockReturnValue('id')
    const narrowBy = (by: number) =>
      movePoints(({ x, y }) => ({ x: x > 300 ? x - by : x, y }))
    const match = async () => {
      open(
        { paths: narrowBy(220)(sun(60, 40)), shape: narrowBy(170) },
        [92, 50]
      )
      renderWithProviders(both)
      select()
      fireEvent.click((await findBoth())[0]!)
      cleanup()
    }
    act(() => {
      useWindowStore.setState({ tab: 'selection' })
      foldDetails(false)
    })
    await match()
    expect(create).not.toHaveBeenCalled()
    act(() => foldDetails(true))
    await match()
    expect(create.mock.calls[0]![0].title).toMatch(/先調到/)
    create.mockRestore()
  })

  it('leaves a phone its row, which names the sheet instead', async () => {
    const isWide = vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: false,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList
    )
    renderWithProviders(
      <PartWeightProvider>
        <MatchWeightButton />
        <PhoneNav />
      </PartWeightProvider>
    )
    expect(screen.getByRole('button', { name: '調整' })).toBeVisible()
    select()
    expect(
      await screen.findByRole('button', { name: '調整 太細' })
    ).toBeVisible()
    expect(queryMatch()).toBeNull()
    isWide.mockRestore()
  })
})

describe('locked contours', () => {
  const both = () => [...sun(60, 40), ...sun(60, 40, 550)]
  const lock = (ids: string[]) =>
    act(() => setLockedPathIds(glyphNow(), new Set(ids)))
  const SECOND = ['outer550', 'lower550', 'upper550']

  it('stay as they are when they are selected as well', () => {
    open({ paths: both(), finished: [] })
    renderWithProviders(<Bar />)
    lock(SECOND)
    const before = pathsNow()
    select()
    act(() => upright().focus())
    type(upright(), '80')
    fireEvent.keyDown(upright(), { key: 'Enter' })
    expect(measurePartWeight(pathsNow().slice(0, 3))!.x).toBe(80)
    expect(pathsNow().slice(3)).toEqual(before.slice(3))
  })

  it('keep only the shape around them or inside them from changing', () => {
    open({ paths: both(), finished: [] })
    renderWithProviders(<Bar />)
    lock(['lower100'])
    select(pathsNow().slice(0, 1))
    expect(screen.queryByRole('textbox')).toBeNull()
    // The other shape can be changed, also with everything selected.
    select()
    const before = pathsNow()
    act(() => upright().focus())
    type(upright(), '80')
    fireEvent.keyDown(upright(), { key: 'Enter' })
    expect(pathsNow().slice(0, 3)).toEqual(before.slice(0, 3))
    expect(measurePartWeight(pathsNow().slice(3))!.x).toBe(80)
  })

  it('end a preview when they are locked under it', () => {
    open({ paths: both(), finished: [] })
    renderWithProviders(<Bar />)
    const before = pathsNow()
    select(before.slice(0, 3))
    type(upright(), '80')
    expect(preview()).not.toBeNull()
    lock(['outer100', 'lower100', 'upper100'])
    expect(preview()).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(pathsNow()).toBe(before)
  })
})
