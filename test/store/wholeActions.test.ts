import { beforeEach, expect, it } from 'vitest'
import type { GlyphData, PathData } from '@/domain'
import { useStore } from '@/store'

const square = (id: string, x: number): PathData => ({
  id,
  closed: true,
  nodes: [
    [x, 0],
    [x + 100, 0],
    [x + 100, 100],
    [x, 100],
  ].map(([nodeX, y], index) => ({
    id: `n${index}`,
    x: nodeX!,
    y: y!,
    kind: 'oncurve',
    segmentType: 'line',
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
const load = (layers: GlyphData['layers']) => {
  useStore.getState().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphs: {
      晴: {
        id: '晴',
        name: '晴',
        unicodes: ['6674'],
        activeLayerId: 'regular',
        layerOrder: Object.keys(layers!),
        layers,
      },
    },
  })
  useStore.temporal.getState().clear()
}
const layers = () => useStore.getState().fontData!.glyphs['晴']!.layers!
const other = { masterId: 'bold', width: 1000, paths: [square('c', 50)] }
const put = (others = [other]) => {
  let pathIds: string[][] | null = null
  useStore
    .getState()
    .putWhole(
      '晴',
      'regular',
      { width: 900, parts: [[square('a', 0)], [square('b', 300)]] },
      others,
      (added) => (pathIds = added)
    )
  return pathIds
}

beforeEach(() => load({ regular: layer('regular'), bold: layer('bold') }))

it('fills all empty masters in one undo step', () => {
  const added = put()

  expect(added).toEqual(layers().regular!.paths.map(({ id }) => [id]))
  expect(layers().regular!.metrics).toMatchObject({ lsb: 0, rsb: 600 })
  expect(layers().bold!.paths).toHaveLength(1)
  expect(layers().bold!.metrics.lsb).toBe(50)
  expect(useStore.getState().dirtyGlyphIds).toEqual(['晴'])
  expect(useStore.getState().masterEdit?.layers).toMatchObject([{ id: 'bold' }])

  useStore.temporal.getState().undo()
  expect(layers().regular!.paths).toEqual([])
  expect(layers().bold!.paths).toEqual([])
})

it('adds the layer of a master that has none', () => {
  load({ regular: layer('regular') })
  put()
  expect(layers().bold).toMatchObject({ type: 'master', id: 'bold' })
  expect(layers().bold!.paths).toHaveLength(1)
})

it('never adds to anything that is drawn', () => {
  load({ regular: layer('regular', [square('mine', 0)]), bold: layer('bold') })
  expect(put()).toBeNull()
  expect(layers().regular!.paths.map(({ id }) => id)).toEqual(['mine'])
  expect(layers().bold!.paths).toEqual([])

  load({ regular: layer('regular'), bold: layer('bold', [square('mine', 0)]) })
  expect(put()).toHaveLength(2)
  expect(layers().bold!.paths.map(({ id }) => id)).toEqual(['mine'])
})

it('sets a width where there is none', () => {
  const narrow = (id: string) => ({
    ...layer(id),
    metrics: { width: 0, lsb: 0, rsb: 0 },
  })
  load({ regular: narrow('regular'), bold: narrow('bold') })
  put()
  expect(layers().regular!.metrics).toEqual({ width: 900, lsb: 0, rsb: 500 })
  expect(layers().bold!.metrics.width).toBe(1000)
})

it('tells the outlines before anyone hears of the change', () => {
  let pathIds: string[][] = []
  const seen: string[][][] = []
  const unsubscribe = useStore.subscribe(() => seen.push(pathIds))
  useStore
    .getState()
    .putWhole(
      '晴',
      'regular',
      { width: 1000, parts: [[square('a', 0)]] },
      [],
      (added) => (pathIds = added)
    )
  unsubscribe()
  expect(seen[0]).toEqual([[layers().regular!.paths[0]!.id]])
})

const putPart = (beside: PathData[]) =>
  useStore
    .getState()
    .putPart('晴', [square('part', 300)], [{ ...other, beside }])

it('puts a part beside what is drawn, in one undo step', () => {
  const drawn = [square('mine', 0)]
  const inBold = [square('bold', 0)]
  load({ regular: layer('regular', drawn), bold: layer('bold', inBold) })
  const added = putPart(layers().bold!.paths)

  expect(layers().regular!.paths.map(({ id }) => id)).toEqual([
    'mine',
    ...added,
  ])
  expect(layers().regular!.metrics.rsb).toBe(600)
  expect(layers().bold!.paths).toHaveLength(2)
  expect(useStore.getState().masterEdit?.layers).toMatchObject([
    { id: 'bold', before: inBold },
  ])

  useStore.temporal.getState().undo()
  expect(layers().regular!.paths).toEqual(drawn)
  expect(layers().bold!.paths).toEqual(inBold)
})

it('leaves a master alone that changed since the part was fitted', () => {
  load({ regular: layer('regular'), bold: layer('bold', [square('mine', 0)]) })
  putPart([])

  expect(layers().regular!.paths).toHaveLength(1)
  expect(layers().bold!.paths.map(({ id }) => id)).toEqual(['mine'])
})
