import { beforeEach, expect, it } from 'vitest'
import type { FontData, GlyphLayerData, PathNode } from '@/domain'
import { listPoints, on } from '@/lib/curves/testOutlines'
import { setKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { listGlyphFaults } from '@/lib/qualityCheck/glyphFaults'
import { useStore } from '@/store'

const box = (x0: number, y0: number, x1: number, y1: number) => [
  on(x0, y0),
  on(x1, y0),
  on(x1, y1),
  on(x0, y1),
]
const makeLayer = (
  id: string,
  outlines: PathNode[][],
  type: GlyphLayerData['type'] = 'master'
): GlyphLayerData => ({
  id,
  name: id,
  type,
  associatedMasterId: type === 'master' ? id : 'light',
  paths: outlines.map((nodes, index) => ({
    id: `${id}-${index}`,
    closed: true,
    nodes: nodes.map((node, at) => ({ ...node, id: `${id}${at}` })),
  })),
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 1000, lsb: 0, rsb: 0 },
})
const load = (...layers: GlyphLayerData[]) => {
  store().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    glyphOrder: ['A'],
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: layers[0]!.id,
        layerOrder: layers.map(({ id }) => id),
        layers: Object.fromEntries(layers.map((layer) => [layer.id, layer])),
      },
    },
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
      light: { id: 'light', name: 'Light', location: { Weight: 0 } },
      bold: { id: 'bold', name: 'Bold', location: { Weight: 100 } },
    },
  } as unknown as FontData)
  store().setSelectedGlyphId('A')
  store().setActiveMasterId(layers[0]!.id)
  useStore.temporal.getState().clear()
}
const store = () => useStore.getState()
const glyph = () => store().fontData!.glyphs.A!
const pathsOf = (id: string) => glyph().layers![id]!.paths
const faults = () => listGlyphFaults(store().fontData, glyph())
const fixFirst = () => store().fixOutlineFault('A', faults()[0]!.id)
const undoSteps = () => useStore.temporal.getState().pastStates.length

const NEARLY = [on(100, 0), on(700, 1), on(700, 60), on(100, 60)]

beforeEach(() => setKeepsMastersAlike(true))

it('takes the extra copy out of every master, in one undo step', () => {
  const light = box(0, 0, 300, 60)
  const bold = box(0, 0, 300, 120)
  load(
    makeLayer('light', [light, light]),
    makeLayer('bold', [bold, bold]),
    makeLayer('backup', [light, light], 'backup')
  )
  const before = store().fontData
  expect(fixFirst()).toBe(true)
  expect(pathsOf('light')).toHaveLength(1)
  expect(pathsOf('bold')).toHaveLength(1)
  expect(pathsOf('backup')).toHaveLength(2)
  expect(store().masterEdit).toMatchObject({
    layers: [{ id: 'bold' }],
    missedIds: [],
  })
  expect(undoSteps()).toBe(1)
  useStore.temporal.getState().undo()
  expect(store().fontData!.glyphs.A!.layers).toEqual(before!.glyphs.A!.layers)
})

it('changes only the open master where masters need not stay alike', () => {
  setKeepsMastersAlike(false)
  const nodes = box(0, 0, 300, 60)
  load(makeLayer('light', [nodes, nodes]), makeLayer('bold', [nodes, nodes]))
  fixFirst()
  expect(pathsOf('light')).toHaveLength(1)
  expect(pathsOf('bold')).toHaveLength(2)
})

it('makes an edge level where it is off and leaves exact masters alone', () => {
  load(makeLayer('light', [NEARLY]), makeLayer('bold', [box(100, 0, 700, 120)]))
  const bold = pathsOf('bold')
  fixFirst()
  expect(listPoints(pathsOf('light')[0]!).slice(0, 2)).toEqual([
    [100, 0],
    [700, 0],
  ])
  expect(pathsOf('bold')).toBe(bold)
  expect(store().masterEdit?.layers ?? []).toEqual([])
  expect(store().masterEdit?.missedIds ?? []).toEqual([])

  load(makeLayer('light', [NEARLY]), makeLayer('bold', [NEARLY]))
  fixFirst()
  expect(pathsOf('bold')[0]!.nodes[1]).toMatchObject({ y: 0 })
  expect(store().masterEdit?.layers).toHaveLength(1)
})

it('leaves a master with other contours as it is', () => {
  const nodes = box(0, 0, 300, 60)
  load(
    makeLayer('light', [nodes, nodes]),
    makeLayer('bold', [nodes, nodes, box(500, 0, 900, 90)])
  )
  fixFirst()
  expect(pathsOf('light')).toHaveLength(1)
  expect(pathsOf('bold')).toHaveLength(3)
})

it('does nothing for a fault that is gone', () => {
  load(makeLayer('light', [NEARLY]))
  const { id } = faults()[0]!
  store().fixOutlineFault('A', id)
  const { fontData } = store()
  expect(store().fixOutlineFault('A', id)).toBe(false)
  expect(store().fontData).toBe(fontData)
  expect(undoSteps()).toBe(1)
})
