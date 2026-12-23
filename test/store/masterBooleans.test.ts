import '@/lib/registerPaper'
import { expect, it } from 'vitest'
import type { FontData, PathData } from '@/domain'
import { useStore } from '@/store'

type Point = [x: number, y: number]

const box = (x1: number, y1: number, x2: number, y2: number): Point[] => [
  [x1, y1],
  [x2, y1],
  [x2, y2],
  [x1, y2],
]

const makeLayer = (id: string, contours: Point[][]) => ({
  id,
  name: id,
  type: 'master' as const,
  associatedMasterId: id,
  paths: contours.map((contour, index) => ({
    id: `${id}${index}`,
    closed: true,
    nodes: contour.map(([x, y], node) => ({
      id: `${id}${index}n${node}`,
      x,
      y,
      kind: 'oncurve' as const,
      segmentType: 'line' as const,
    })),
  })),
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 1000, lsb: 0, rsb: 0 },
})

const areaOf = ({ nodes }: PathData) =>
  nodes.reduce((area, { x, y }, index) => {
    const next = nodes[(index + 1) % nodes.length]!
    return area + (x * next.y - next.x * y) / 2
  }, 0)

it('keeps the hole in every master when an outline and a stroke are united', () => {
  const layers = [
    makeLayer('light', [
      box(100, 100, 900, 900),
      box(150, 150, 850, 850).reverse(),
      box(0, 480, 120, 520),
    ]),
    makeLayer('bold', [
      box(80, 80, 920, 920),
      box(220, 220, 780, 780).reverse(),
      box(0, 440, 150, 560),
    ]),
  ]
  const weight = {
    name: 'Weight',
    tag: 'wght',
    label: 'Weight',
    minValue: 100,
    defaultValue: 100,
    maxValue: 900,
  }
  const store = useStore.getState
  store().loadProjectState('p', 'P', {
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: 'light',
        layerOrder: ['light', 'bold'],
        layers: { light: layers[0], bold: layers[1] },
      },
    },
    axes: { axes: [weight], mappings: [], elidedFallbackName: '' },
    sources: {
      light: { id: 'light', name: 'light', location: { Weight: 100 } },
      bold: { id: 'bold', name: 'bold', location: { Weight: 900 } },
    },
  } as unknown as FontData)
  store().setSelectedGlyphId('A')
  store().setActiveMasterId('light')

  store().applyPathBooleanOperation('A', ['light0', 'light2'], 'union')

  const inkOf = (id: string) =>
    store().fontData!.glyphs.A!.layers![id]!.paths.map(areaOf)
  const sum = (areas: number[]) =>
    Math.abs(areas.reduce((total, area) => total + area, 0))
  expect(inkOf('light')).toHaveLength(2)
  expect(inkOf('bold')).toHaveLength(2)
  expect(sum(inkOf('light'))).toBe(800 ** 2 - 700 ** 2 + 100 * 40)
  expect(sum(inkOf('bold'))).toBe(840 ** 2 - 560 ** 2 + 80 * 120)
})
