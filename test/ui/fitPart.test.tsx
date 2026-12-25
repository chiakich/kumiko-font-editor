// @vitest-environment happy-dom
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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
      '明\t日:12,10,80,190:01\t月:90,10,188,190:01',
      '朋\t日:12,10,80,190:01\t月:90,10,188,190:01',
      '崩\t山:12,10,188,60:01\t月:12,70,188,190:01',
    ].map((line) => {
      const { target, parts } = original.parseCompositionLine(line)!
      return [target, parts] as const
    })
  )
  return { ...original, getGlyphwikiCompositionMap: async () => map }
})

import type { FontData, GlyphData, PathData } from '@/domain'
import { PartFormSection } from '@/features/editor/leftPanel/components/PartFormSection'
import { getPathsBounds } from '@/lib/components/componentAssembly'
import { measureStemWidths } from '@/lib/components/partScaling/stems'
import { measureGap } from '@/lib/components/partSpacing'
import { setKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import {
  getFitsParts,
  setFitsParts,
} from '@/lib/preferences/fitPartsPreference'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const rect = (id: string, [xMin, yMin, xMax, yMax]: number[]): PathData => ({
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
    kind: 'oncurve',
    segmentType: 'line',
  })),
})
const ladder = (id: string, [x1, y1, x2, y2]: number[], stem = 60) =>
  [
    [x1!, y1!, x1! + stem, y2!],
    [x2! - stem, y1!, x2!, y2!],
    [x1! + 30, y1!, x2! - 30, y1! + 40],
    [x1! + 30, y2! - 40, x2! - 30, y2!],
  ].map((bar, index) => rect(`${id}${index}`, bar))

const layer = (id: string, paths: PathData[]) => ({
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
  character: string,
  layers: Record<string, PathData[]>
): GlyphData => ({
  id: character,
  name: character,
  unicodes: [character.codePointAt(0)!.toString(16).toUpperCase()],
  activeLayerId: 'm',
  layerOrder: Object.keys(layers),
  layers: Object.fromEntries(
    Object.entries(layers).map(([id, paths]) => [id, layer(id, paths)])
  ),
})

const sun = (stem?: number) => ladder('ri', [70, -60, 390, 800], stem)
const wide = (stem?: number) => ladder('yue', [130, -60, 870, 800], stem)
const load = (
  glyphs: GlyphData[],
  designspace: Pick<FontData, 'axes' | 'sources'> = {}
) => {
  useStore.getState().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphs: Object.fromEntries(glyphs.map((item) => [item.id, item])),
    ...designspace,
  })
  useStore.temporal.getState().clear()
}
const layersOf = (id: string) =>
  useStore.getState().fontData!.glyphs[id]!.layers!
const added = () => useStore.getState().partReplacementPreview?.added

function Section() {
  const target = useStore((state) => state.fontData!.glyphs['明'])
  return target ? <PartFormSection component="月" glyph={target} /> : null
}

beforeEach(() => {
  setFitsParts(true)
  load([glyph('明', { m: sun() }), glyph('月', { m: wide() })])
})
afterEach(() => {
  setKeepsMastersAlike(true)
  useStore.getState().closeProjectState()
})

it('puts the character itself in as wide as its place', async () => {
  const user = userEvent.setup()
  renderWithProviders(<Section />)
  await waitFor(() => expect(added()).toHaveLength(4))
  const shown = added()!

  expect(measureGap(shown, sun())).toBeGreaterThan(20)
  expect(getPathsBounds(shown)!.xMax).toBeLessThan(980)
  expect(measureStemWidths(shown)!.x).toBeCloseTo(60, -1)
  // It does not have to be resized any more.
  expect(screen.queryByText(/大小不同/)).toBeNull()

  await user.click(screen.getByRole('button', { name: '放進來' }))
  expect(layersOf('明').m!.paths).toHaveLength(8)
  expect(getPathsBounds(layersOf('明').m!.paths.slice(4))).toEqual(
    getPathsBounds(shown)
  )
  act(() => useStore.temporal.getState().undo())
  expect(layersOf('明').m!.paths.map(({ id }) => id)).toEqual(
    sun().map(({ id }) => id)
  )
})

it('only moves the part while the switch is off, and shows that at once', async () => {
  const user = userEvent.setup()
  renderWithProviders(<Section />)
  await waitFor(() => expect(added()).toHaveLength(4))

  await user.click(screen.getByRole('checkbox', { name: /配合這個字/ }))
  const plain = getPathsBounds(added()!)!
  expect(plain.xMax - plain.xMin).toBe(740)
  expect(screen.getByText(/大小不同/)).toBeVisible()
  expect(getFitsParts()).toBe(false)

  await user.click(screen.getByRole('checkbox', { name: /配合這個字/ }))
  expect(getPathsBounds(added()!)!.xMax).toBeLessThan(980)
})

it('says when a part goes in as it was drawn', async () => {
  const [first, ...others] = ladder('yue', [470, -60, 930, 800])
  const open = [{ ...first!, closed: false }, ...others]
  load([glyph('明', { m: sun() }), glyph('朋', { m: [...sun(), ...open] })])
  renderWithProviders(<Section />)
  await waitFor(() => expect(added()).toHaveLength(4))

  expect(screen.getByText(/不適合調整/)).toBeVisible()
  expect(getPathsBounds(added()!)).toEqual(getPathsBounds(open))
})

it('follows the drawing after an edit', async () => {
  load([
    glyph('明', { m: sun() }),
    glyph('朋', { m: [...sun(), ...ladder('yue', [470, -60, 930, 800])] }),
  ])
  renderWithProviders(<Section />)
  await waitFor(() => expect(added()).toHaveLength(4))
  expect(getPathsBounds(added()!)!.xMin).toBeLessThan(472)

  const reaching = ladder('ri', [70, -60, 430, 800])
  act(() =>
    useStore.getState().updateNodePositions(
      '明',
      reaching.flatMap(({ id, nodes }) =>
        nodes.map((node) => ({
          pathId: id,
          nodeId: node.id,
          newPos: { x: node.x, y: node.y },
        }))
      )
    )
  )
  await waitFor(() =>
    expect(getPathsBounds(added()!)!.xMin).toBeGreaterThan(475)
  )
})

it('keeps the size of a part that is there, and has no switch for that', async () => {
  const user = userEvent.setup()
  load([
    glyph('明', { m: [...sun(), ...ladder('mine', [460, -60, 930, 800])] }),
    glyph('朋', { m: [...sun(), ...ladder('other', [480, -40, 900, 780])] }),
  ])
  renderWithProviders(<Section />)
  await user.click(await screen.findByRole('button', { name: '朋' }))

  expect(getPathsBounds(added()!)).toMatchObject({ xMin: 480, xMax: 900 })
  expect(screen.queryByRole('checkbox')).toBeNull()
})

const twoMasters = {
  axes: {
    axes: [
      {
        name: 'Weight',
        tag: 'wght',
        minValue: 0,
        defaultValue: 0,
        maxValue: 100,
      },
    ],
    mappings: [],
  },
  sources: {
    m: { id: 'm', name: '細', location: { Weight: 0 } },
    bold: { id: 'bold', name: '粗', location: { Weight: 100 } },
  },
}

it('puts the same part into the masters that lack it as well', async () => {
  const user = userEvent.setup()
  const glyphs = [
    glyph('明', { m: sun(), bold: sun(110) }),
    glyph('月', { m: wide(), bold: wide(110) }),
  ]
  load(glyphs, twoMasters)
  renderWithProviders(<Section />)
  expect(await screen.findByText('粗 也會放進同樣的部件。')).toBeVisible()

  await user.click(screen.getByRole('button', { name: '放進來' }))
  const { m, bold } = layersOf('明')
  expect([m!.paths.length, bold!.paths.length]).toEqual([8, 8])
  expect(measureStemWidths(bold!.paths.slice(4))!.x).toBeCloseTo(110, -1)
  expect(measureGap(bold!.paths.slice(4), sun(110))).toBeGreaterThan(20)

  act(() => useStore.temporal.getState().undo())
  expect(layersOf('明').m!.paths).toHaveLength(4)
  expect(layersOf('明').bold!.paths).toHaveLength(4)
})

it('puts it into all masters also right after an edit of them', async () => {
  load(
    [
      glyph('明', { m: sun(), bold: sun(110) }),
      glyph('月', { m: wide(), bold: wide(110) }),
    ],
    twoMasters
  )
  renderWithProviders(<Section />)
  await waitFor(() => expect(added()).toHaveLength(4))

  // Only what has settled can be an edit behind.
  await act(() => new Promise((resolve) => setTimeout(resolve, 300)))

  const { insertPoint } = useStore.getState()
  act(() => void insertPoint('明', 'ri0', { segment: 0, curve: 0, t: 0.5 }))
  expect(layersOf('明').bold!.paths[0]!.nodes).toHaveLength(5)
  fireEvent.click(screen.getByRole('button', { name: '放進來' }))
  const { m, bold } = layersOf('明')
  expect([m!.paths.length, bold!.paths.length]).toEqual([8, 8])
})

it('leaves masters alone that are drawn, or not to go along', async () => {
  const user = userEvent.setup()
  const glyphs = (bold: PathData[]) => [
    glyph('明', { m: sun(), bold }),
    glyph('月', { m: wide(), bold: wide(110) }),
  ]
  load(
    glyphs([...sun(110), ...ladder('mine', [460, -60, 930, 800], 110)]),
    twoMasters
  )
  const { unmount } = renderWithProviders(<Section />)
  await user.click(await screen.findByRole('button', { name: '放進來' }))
  expect(layersOf('明').bold!.paths).toHaveLength(8)
  expect(layersOf('明').bold!.paths[4]!.id).toBe('mine0')
  unmount()

  setKeepsMastersAlike(false)
  load(glyphs(sun(110)), twoMasters)
  renderWithProviders(<Section />)
  await user.click(await screen.findByRole('button', { name: '放進來' }))
  expect(layersOf('明').m!.paths).toHaveLength(8)
  expect(layersOf('明').bold!.paths).toHaveLength(4)
})
