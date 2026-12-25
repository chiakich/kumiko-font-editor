// @vitest-environment happy-dom
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { requestWhole } = vi.hoisted(() => ({ requestWhole: vi.fn() }))
vi.mock('@/lib/components/wholeCharacterClient', () => ({ requestWhole }))

import type { GlyphData, PathData } from '@/domain'
import { WholeCharacterSection } from '@/features/editor/leftPanel/components/WholeCharacterSection'
import { getPlacedParts } from '@/features/editor/leftPanel/utils/placedParts'
import type { WholeCharacter } from '@/lib/components/wholeCharacter'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const rect = (id: string, xMin: number): PathData => ({
  id,
  closed: true,
  nodes: [
    [xMin, 0],
    [xMin + 300, 0],
    [xMin + 300, 700],
    [xMin, 700],
  ].map(([x, y], index) => ({
    id: `${id}-${index}`,
    x: x!,
    y: y!,
    kind: 'oncurve' as const,
    segmentType: 'line' as const,
  })),
})
const layer = (id: string, paths: PathData[] = []) => ({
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
const glyph = (
  id: string,
  layers = [layer('light'), layer('bold')]
): GlyphData => ({
  id,
  name: id,
  unicodes: [id.codePointAt(0)!.toString(16).toUpperCase()],
  activeLayerId: 'light',
  layerOrder: layers.map((item) => item.id),
  layers: Object.fromEntries(layers.map((item) => [item.id, item])),
})
const left = { x1: 10, y1: 10, x2: 90, y2: 190 }
const right = { x1: 100, y1: 10, x2: 190, y2: 190 }
const whole = (
  from: string,
  masterIds = ['light', 'bold']
): WholeCharacter => ({
  layers: masterIds.map((masterId) => ({
    masterId,
    advanceWidth: 1000,
    parts: [
      {
        places: [{ form: '日', box: left }],
        from,
        paths: [rect(`${from}1`, 60)],
      },
      {
        places: [{ form: '青', box: right }],
        from: '請',
        paths: [rect(`${from}2`, 500)],
      },
    ],
  })),
})

const load = (target: GlyphData) => {
  useStore.getState().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    axes: {
      axes: [
        {
          name: 'Weight',
          tag: 'wght',
          minValue: 300,
          defaultValue: 300,
          maxValue: 700,
        },
      ],
      mappings: [],
    },
    sources: {
      light: { id: 'light', name: 'Light', location: { Weight: 300 } },
      bold: { id: 'bold', name: 'Bold', location: { Weight: 700 } },
    },
    glyphs: {
      晴: target,
      清: glyph('清'),
      明: glyph('明', [
        layer('light', [rect('d', 0)]),
        layer('bold', [rect('d', 0)]),
      ]),
    },
  } as never)
  useStore.temporal.getState().clear()
}
const pathsOf = (layerId = 'light') =>
  useStore.getState().fontData!.glyphs['晴']!.layers![layerId]!.paths
const preview = () =>
  useStore.getState().partReplacementPreview?.added.map(({ id }) => id)
const section = (id = '晴') => (
  <WholeCharacterSection key={id} glyphId={id} isWanted>
    <p>one by one</p>
  </WholeCharacterSection>
)
function Selected() {
  return section(useStore((state) => state.selectedGlyphId)!)
}

beforeEach(() => {
  requestWhole.mockReset()
  load(glyph('晴'))
})
afterEach(() => useStore.getState().closeProjectState())

it('shows the whole character on the canvas and puts it into all masters', async () => {
  const user = userEvent.setup()
  requestWhole.mockResolvedValue(whole('明'))
  renderWithProviders(section())

  const insert = await screen.findByRole('button', { name: '放進整個字' })
  expect(preview()).toEqual(['明1', '明2'])
  expect(pathsOf()).toEqual([])
  expect(screen.queryByText('one by one')).toBeNull()
  expect(screen.getByText('Bold 也會用同樣的部件拼好。')).toBeVisible()
  expect(requestWhole.mock.calls[0]![0]).toMatchObject({
    character: '晴',
    masters: [{ id: 'light' }, { id: 'bold', drawn: [] }],
  })

  await user.click(insert)
  expect(pathsOf()).toHaveLength(2)
  expect(pathsOf('bold')).toHaveLength(2)
  expect(preview()).toBeUndefined()
  expect(screen.getByText('one by one')).toBeVisible()
  expect(
    [...getPlacedParts('p', '晴', 'light').values()].map(({ form }) => form)
  ).toEqual(['日', '青'])

  act(() => useStore.temporal.getState().undo())
  expect(pathsOf()).toEqual([])
  expect(pathsOf('bold')).toEqual([])
  expect(preview()).toEqual(['明1', '明2'])
  expect(requestWhole).toHaveBeenCalledTimes(1)
})

it('takes no part from a character that is not all shown', async () => {
  requestWhole.mockResolvedValue(null)
  const corner = { type: 'Corner', name: '_corner.x', origin: [0, 1] }
  const drawn = [layer('light', [rect('d', 0)]), layer('bold', [rect('d', 0)])]
  // Only one of its masters has the corner.
  const cornered = [drawn[0]!, { ...drawn[1]!, hints: [corner] }]
  const composed = (glyphId: string) =>
    ['light', 'bold'].map((id) => ({
      ...layer(id),
      componentRefs: [
        { id, glyphId, x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
      ],
    }))
  load(glyph('晴'))
  useStore.setState(({ fontData }) => ({
    fontData: {
      ...fontData!,
      glyphs: {
        ...fontData!.glyphs,
        請: glyph('請', cornered),
        倩: glyph('倩', composed('請')),
        萌: glyph('萌', composed('明')),
      },
    },
  }))
  renderWithProviders(section())
  await waitFor(() => expect(requestWhole).toHaveBeenCalled())

  const { loadCharacters } = requestWhole.mock.calls[0]![0]
  const loaded: Array<Map<string, unknown>> = await loadCharacters([
    ...'明請倩萌',
  ])
  expect(loaded.map((master) => [...master.keys()])).toEqual([
    ['明', '萌'],
    ['明', '萌'],
  ])
})

it('goes to the parts and back', async () => {
  const user = userEvent.setup()
  requestWhole.mockResolvedValue(whole('明'))
  renderWithProviders(section())

  await user.click(await screen.findByRole('button', { name: /改成一個一個/ }))
  expect(screen.getByText('one by one')).toBeVisible()
  expect(preview()).toBeUndefined()
  await user.click(screen.getByRole('button', { name: '改成放整個字' }))
  expect(preview()).toEqual(['明1', '明2'])
})

it.each([
  ['nothing good was found', () => requestWhole.mockResolvedValue(null)],
  ['it failed', () => requestWhole.mockRejectedValue(new Error('no'))],
])('shows the parts without a word when %s', async (_, prepare) => {
  prepare()
  renderWithProviders(section())
  expect(await screen.findByText('one by one')).toBeVisible()
  expect(screen.queryByRole('button')).toBeNull()
})

it('never offers it for a character that has something drawn', async () => {
  requestWhole.mockResolvedValue(whole('明'))
  load(glyph('晴', [layer('light', [rect('mine', 0)]), layer('bold')]))
  renderWithProviders(section())
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  expect(screen.getByText('one by one')).toBeVisible()
  expect(requestWhole).not.toHaveBeenCalled()
})

it('never offers it beside a master that is made of components', async () => {
  requestWhole.mockResolvedValue(whole('明'))
  const ref = { id: 'r', glyphId: '明', x: 0, y: 0, scaleX: 1, scaleY: 1 }
  const composed = {
    ...layer('bold'),
    componentRefs: [{ ...ref, rotation: 0 }],
  }
  load(glyph('晴', [layer('light'), composed]))
  renderWithProviders(section())
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  expect(screen.getByText('one by one')).toBeVisible()
  expect(requestWhole).not.toHaveBeenCalled()
})

it('drops the result of the character before', async () => {
  let finish: (found: WholeCharacter) => void = () => undefined
  let signal: AbortSignal | undefined
  requestWhole.mockImplementationOnce((request: { signal: AbortSignal }) => {
    signal = request.signal
    return new Promise((resolve) => (finish = resolve))
  })
  requestWhole.mockResolvedValue(null)
  useStore.setState({ selectedGlyphId: '晴' })
  renderWithProviders(<Selected />)
  await waitFor(() => expect(requestWhole).toHaveBeenCalledTimes(1))

  act(() => useStore.setState({ selectedGlyphId: '清' }))
  expect(signal!.aborted).toBe(true)
  await act(async () => finish(whole('明')))
  expect(screen.getByText('one by one')).toBeVisible()
  expect(preview()).toBeUndefined()
})

it('does not take the parts away for a result that comes late', async () => {
  const user = userEvent.setup()
  let finish: (found: WholeCharacter) => void = () => undefined
  requestWhole.mockImplementation(
    () => new Promise((resolve) => (finish = resolve))
  )
  renderWithProviders(section())
  expect(
    await screen.findByText('one by one', undefined, { timeout: 2500 })
  ).toBeVisible()
  await act(async () => finish(whole('明')))
  expect(screen.getByText('one by one')).toBeVisible()
  expect(preview()).toBeUndefined()
  await user.click(screen.getByRole('button', { name: '改成放整個字' }))
  expect(preview()).toEqual(['明1', '明2'])
})

it('tells what it shows, for the height of the window', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  requestWhole.mockResolvedValue(whole('明'))
  renderWithProviders(
    <WholeCharacterSection glyphId="晴" isWanted onChange={onChange}>
      {null}
    </WholeCharacterSection>
  )
  expect(onChange).toHaveBeenLastCalledWith('searching')
  await user.click(
    await screen.findByRole('button', { name: '改成一個一個放部件' })
  )
  expect(onChange.mock.calls.flat()).toContain('suggestion')
  expect(onChange).toHaveBeenLastCalledWith(null)
})
