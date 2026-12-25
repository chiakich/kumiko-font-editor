// @vitest-environment happy-dom
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { loadGlyphs } = vi.hoisted(() => ({ loadGlyphs: vi.fn() }))
vi.mock('@/lib/project/projectRepository', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadProjectGlyphGeometryClosure: loadGlyphs,
}))

import type { FontData, GlyphData, PathData, StrokeCut } from '@/domain'
import {
  buildNewStroke,
  getIsBrushFlat,
  getNextCut,
  getNextWeight,
} from '@/features/editor/strokes/drawing'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import { useStrokeWorkspace } from '@/features/editor/strokes/useStrokeWorkspace'
import type { ToolId } from '@/features/editor/canvas/workspace/types'
import { setIsBrushFlat } from '@/lib/preferences/brushPreference'
import { outlineStroke } from '@/lib/strokes/strokeOutline'
import { useStore } from '@/store'

const stroke = (
  [fromX, fromY]: number[],
  [toX, toY]: number[],
  cut: StrokeCut
): PathData => ({
  id: `${fromX},${fromY}`,
  closed: true,
  nodes: outlineStroke(
    {
      line: [
        { kind: 'oncurve', x: fromX!, y: fromY! },
        { kind: 'oncurve', x: toX!, y: toY! },
      ],
      weight: { x: 80, y: 60 },
      cut,
      startWeight: 100,
      endWeight: 100,
    },
    { kind: 'cubic' }
  )!,
})
const cross = (cut: StrokeCut) => [
  stroke([100, 400], [900, 400], cut),
  stroke([500, 800], [500, 0], cut),
]
const glyph = (
  id: string,
  layers: Record<string, PathData[]>,
  part?: string
): GlyphData =>
  ({
    id,
    name: id,
    unicodes: [id.codePointAt(0)!.toString(16)],
    activeLayerId: Object.keys(layers)[0],
    layerOrder: Object.keys(layers),
    layers: Object.fromEntries(
      Object.entries(layers).map(([layerId, paths]) => [
        layerId,
        {
          id: layerId,
          name: layerId,
          type: 'master',
          associatedMasterId: layerId,
          paths,
          componentRefs: part
            ? [
                {
                  id: 'c',
                  glyphId: part,
                  x: 0,
                  y: 0,
                  scaleX: 1,
                  scaleY: 1,
                  rotation: 0,
                },
              ]
            : [],
          anchors: [],
          guidelines: [],
          metrics: { width: 1000, lsb: 0, rsb: 0 },
        },
      ])
    ),
  }) as GlyphData

const NO_SCENE = { current: null }
const CHARACTERS = [...'一二三四五']
const open = (
  projectId: string,
  glyphs: GlyphData[],
  font: Partial<FontData> = {}
) => {
  const all = [glyph('丫', { L: [] }), ...glyphs]
  loadGlyphs.mockImplementation(async (_: string, ids: string[]) =>
    all.filter(({ id }) => ids.includes(id))
  )
  useStore.getState().loadProjectState(projectId, projectId, {
    unitsPerEm: 1000,
    glyphs: Object.fromEntries(all.map((item) => [item.id, item])),
    ...font,
  } as FontData)
}
const openDrawnWith = (projectId: string, cut: StrokeCut) =>
  open(
    projectId,
    CHARACTERS.map((id) => glyph(id, { L: cross(cut) }))
  )
const work = (glyphId: string, toolId: ToolId) =>
  renderHook(
    (props: { toolId: ToolId }) =>
      useStrokeWorkspace(glyphId, props.toolId, NO_SCENE),
    { initialProps: { toolId } }
  )
const takeTool = () => work('丫', 'stroke')
const measured = () =>
  waitFor(() => expect(useStrokeState.getState().fontWeights).not.toBeNull())
const LINE = [
  { kind: 'oncurve' as const, x: 0, y: 0 },
  { kind: 'oncurve' as const, x: 300, y: 0 },
]

beforeEach(() => {
  localStorage.clear()
  loadGlyphs.mockClear()
})
afterEach(() => {
  cleanup()
  useStore.getState().closeProjectState()
  useStrokeState.setState(useStrokeState.getInitialState(), true)
})

it('gives the first stroke the round ends and the weight of the font', async () => {
  openDrawnWith('round', 'round')
  takeTool()
  expect(getNextCut()).toBe('square')
  await measured()
  expect(buildNewStroke('丫', LINE)).toMatchObject({
    cut: 'round',
    weight: { x: 80, y: 60 },
  })
  expect(getIsBrushFlat()).toBe(false)
})

it('cuts the ends flat in a font with flat ones, also of the brush', async () => {
  openDrawnWith('flat', 'square')
  takeTool()
  await measured()
  expect(getNextCut()).toBe('square')
  expect(getIsBrushFlat()).toBe(true)
})

it('stays as it was where the ends of the font differ', async () => {
  open(
    'mixed',
    CHARACTERS.slice(0, 4).map((id, index) =>
      glyph(id, { L: cross(index % 2 ? 'round' : 'square') })
    )
  )
  takeTool()
  await measured()
  expect(getNextCut()).toBe('square')
  expect(getIsBrushFlat()).toBe(false)
})

it('does not measure characters that are not all shown', async () => {
  open(
    'corners',
    [...CHARACTERS, '六', '七', '八'].map((id, index) => {
      const isShown = index < CHARACTERS.length
      const item = glyph(id, { L: cross(isShown ? 'square' : 'round') })
      const hints = [{ type: 'Corner', name: '_corner.x', origin: [0, 1] }]
      return isShown
        ? item
        : { ...item, layers: { L: { ...item.layers!.L!, hints } } }
    })
  )
  takeTool()
  await measured()
  expect(getIsBrushFlat()).toBe(true)
})

it('reads characters that are made of components', async () => {
  open('components', [
    ...CHARACTERS.map((id) => glyph(id, { L: [] }, 'part')),
    glyph('part', { L: cross('round') }),
  ])
  loadGlyphs.mockImplementation(async () =>
    Object.values(useStore.getState().fontData!.glyphs)
  )
  takeTool()
  await measured()
  expect(getNextCut()).toBe('round')
  expect(getNextWeight('丫')).toEqual({ x: 80, y: 60 })
})

it('takes the ends of the other masters where one has none yet', async () => {
  const source = (id: string, weight: number) => ({
    id,
    name: id,
    location: { weight },
  })
  open(
    'masters',
    CHARACTERS.map((id) => glyph(id, { Light: cross('round'), Bold: [] })),
    {
      axes: {
        axes: [
          {
            name: 'weight',
            tag: 'wght',
            label: 'Weight',
            minValue: 0,
            defaultValue: 0,
            maxValue: 100,
          },
        ],
        mappings: [],
      },
      sources: { Light: source('Light', 0), Bold: source('Bold', 100) },
    } as never
  )
  useStore.setState({ activeMasterId: 'Bold' })
  takeTool()
  await measured()
  expect(getNextCut()).toBe('round')
})

it('keeps ends chosen by hand until another font is opened', async () => {
  openDrawnWith('one', 'round')
  const { unmount } = takeTool()
  await measured()
  useStrokeState.setState(({ next }) => ({ next: { ...next, cut: 'level' } }))
  expect(getNextCut()).toBe('level')
  // Back to the overview and into another character.
  unmount()
  const again = takeTool()
  expect(getNextCut()).toBe('level')
  await measured()
  expect(getNextCut()).toBe('level')
  again.unmount()

  openDrawnWith('two', 'round')
  takeTool()
  await measured()
  expect(getNextCut()).toBe('round')
})

it('keeps the ends chosen for the brush, round ones in a flat font too', async () => {
  openDrawnWith('brush', 'square')
  takeTool()
  await measured()
  setIsBrushFlat(false)
  expect(getIsBrushFlat()).toBe(false)
  expect(localStorage.getItem('kumiko.app.brushIsFlat.v1')).toBe('false')
})

it('knows the ends before the tool is chosen for an empty character', async () => {
  openDrawnWith('early', 'round')
  const { rerender } = work('丫', 'pointer')
  await measured()
  rerender({ toolId: 'stroke' })
  expect(getNextCut()).toBe('round')
  expect(loadGlyphs).toHaveBeenCalledOnce()
})

it('measures once when the tool is chosen meanwhile', async () => {
  openDrawnWith('meanwhile', 'round')
  let release = () => {}
  const waiting = new Promise<void>((resolve) => (release = resolve))
  const load = loadGlyphs.getMockImplementation()!
  loadGlyphs.mockImplementation(async (...args) => {
    await waiting
    return load(...args)
  })
  const { rerender } = work('丫', 'pointer')
  await waitFor(() => expect(loadGlyphs).toHaveBeenCalledOnce())
  rerender({ toolId: 'stroke' })
  release()
  await measured()
  expect(getNextCut()).toBe('round')
  expect(loadGlyphs).toHaveBeenCalledOnce()
})

it('measures nothing when a finished character is only looked at', async () => {
  vi.useFakeTimers()
  try {
    openDrawnWith('finished', 'round')
    work('一', 'pointer')
    await vi.advanceTimersByTimeAsync(2000)
    expect(loadGlyphs).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})
