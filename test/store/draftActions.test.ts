import { beforeEach, expect, it } from 'vitest'
import type { FontData, GlyphData, PathData } from '@/domain'
import { createBackupLayer } from '@/domain/glyphLayerOps'
import { getGlyphLayer } from '@/domain/glyphLayer'
import { needsReview } from '@/lib/glyph/glyphReview'
import { useStore } from '@/store'

const square = (size: number): PathData => ({
  id: `square-${size}`,
  closed: true,
  nodes: [
    [100, 0],
    [100 + size, 0],
    [100 + size, size],
    [100, size],
  ].map(([x, y], index) => ({
    id: `n${index}`,
    x: x!,
    y: y!,
    kind: 'oncurve',
    segmentType: 'line',
  })),
})

const glyph = (id: string, paths: PathData[]): GlyphData => ({
  id,
  name: id,
  unicodes: [id.slice(3)],
  activeLayerId: 'regular',
  layerOrder: ['regular'],
  layers: {
    regular: {
      id: 'regular',
      name: 'Regular',
      type: 'master',
      associatedMasterId: 'regular',
      paths,
      componentRefs: [],
      anchors: [],
      guidelines: [],
      metrics: { width: 1000, lsb: 0, rsb: 0 },
    },
  },
})

const draft = (id: string, size = 500) => ({
  glyph: { id, name: id, unicode: id.slice(3) },
  paths: [square(size)],
  width: 900,
})

const { saveGlyphDrafts, markGlyphsReviewed, replacePaths } =
  useStore.getState()
const glyphs = () => useStore.getState().fontData!.glyphs
const sizeOf = (id: string, layerId = 'regular') =>
  getGlyphLayer(glyphs()[id], layerId)!.paths[0]?.nodes[2]!.y

beforeEach(() => {
  useStore.setState({
    projectId: 'project',
    activeMasterId: null,
    selectedGlyphId: 'uni5C71',
    dirtyGlyphIds: [],
    overviewCustomFilters: [],
    fontData: {
      unitsPerEm: 1000,
      glyphOrder: ['uni5C71', 'uni5DDD'],
      glyphs: {
        uni5C71: glyph('uni5C71', [square(700)]),
        uni5DDD: glyph('uni5DDD', []),
      },
    } as FontData,
  })
  useStore.temporal.getState().clear()
})

it('fills missing and empty glyphs in one step and marks them', () => {
  expect(saveGlyphDrafts([draft('uni5DDD'), draft('uni6D77')])).toEqual([
    'uni5DDD',
    'uni6D77',
  ])

  const state = useStore.getState()
  expect(glyphs().uni6D77).toMatchObject({ unicodes: ['6D77'] })
  expect(getGlyphLayer(glyphs().uni6D77, null)!.metrics).toEqual({
    width: 900,
    lsb: 100,
    rsb: 300,
  })
  expect(['uni5DDD', 'uni6D77'].every((id) => needsReview(glyphs()[id]!))).toBe(
    true
  )
  expect(state.dirtyGlyphIds).toEqual(['uni5DDD', 'uni6D77'])
  expect(state.selectedGlyphId).toBe('uni5C71')
  expect(state.overviewCustomFilters.map(({ id }) => id)).toEqual([
    'needs-review',
  ])

  useStore.temporal.getState().undo()
  expect(glyphs().uni6D77).toBeUndefined()
  expect(getGlyphLayer(glyphs().uni5DDD, null)!.paths).toEqual([])
  expect(needsReview(glyphs().uni5DDD!)).toBe(false)
})

it('never replaces what the user drew', () => {
  expect(saveGlyphDrafts([draft('uni5C71')])).toEqual([])

  expect(sizeOf('uni5C71')).toBe(700)
  expect(useStore.getState().dirtyGlyphIds).toEqual([])
  expect(useStore.temporal.getState().pastStates).toHaveLength(0)
})

it('replaces its own draft only until the user changes or accepts it', () => {
  saveGlyphDrafts([draft('uni5DDD', 500)])
  expect(saveGlyphDrafts([draft('uni5DDD', 510)])).toEqual(['uni5DDD'])
  expect(sizeOf('uni5DDD')).toBe(510)

  const [path] = getGlyphLayer(glyphs().uni5DDD, null)!.paths
  replacePaths('uni5DDD', [path!.id], [square(520)])
  expect(saveGlyphDrafts([draft('uni5DDD', 530)])).toEqual([])
  expect(needsReview(glyphs().uni5DDD!)).toBe(true)

  saveGlyphDrafts([draft('uni6D77', 500)])
  markGlyphsReviewed(['uni6D77', 'uni5C71'])
  expect(needsReview(glyphs().uni6D77!)).toBe(false)
  expect(glyphs().uni6D77!.customData).toBeUndefined()
  expect(saveGlyphDrafts([draft('uni6D77', 530)])).toEqual([])
})

it('draws only the selected master', () => {
  useStore.setState((state) => ({
    activeMasterId: 'bold',
    fontData: {
      ...state.fontData!,
      sources: {
        regular: { id: 'regular', name: 'Regular', location: {} },
        bold: { id: 'bold', name: 'Bold', location: {} },
      } as unknown as FontData['sources'],
    },
  }))

  expect(saveGlyphDrafts([draft('uni5C71')])).toEqual(['uni5C71'])

  expect(sizeOf('uni5C71')).toBe(700)
  expect(sizeOf('uni5C71', 'bold')).toBe(500)
  expect(glyphs().uni5C71!.layerOrder).toEqual(['regular', 'bold'])
})

it('lets later edits go to the master that is shown', () => {
  useStore.setState((state) => ({
    activeMasterId: 'bold',
    selectedLayerId: 'bold',
    editLocation: { Weight: 700 },
    fontData: {
      ...state.fontData!,
      axes: {
        axes: [
          {
            name: 'Weight',
            tag: 'wght',
            minValue: 400,
            defaultValue: 400,
            maxValue: 700,
          },
        ],
      } as unknown as FontData['axes'],
      sources: {
        regular: { id: 'regular', name: 'Regular', location: { Weight: 400 } },
        bold: { id: 'bold', name: 'Bold', location: { Weight: 700 } },
      } as unknown as FontData['sources'],
    },
  }))

  saveGlyphDrafts([draft('uni5C71')])

  expect(glyphs().uni5C71!.activeLayerId).toBe('bold')
})

it('fills the master although a backup is shown', () => {
  useStore.setState((state) => {
    const backedUp = createBackupLayer(glyph('uni5DDD', []), 'backup')
    return {
      fontData: {
        ...state.fontData!,
        glyphs: {
          ...state.fontData!.glyphs,
          uni5DDD: { ...backedUp, activeLayerId: 'backup' },
        },
      },
    }
  })

  expect(saveGlyphDrafts([draft('uni5DDD')])).toEqual(['uni5DDD'])

  expect(sizeOf('uni5DDD')).toBe(500)
  expect(getGlyphLayer(glyphs().uni5DDD, 'backup')!.paths).toEqual([])
})
