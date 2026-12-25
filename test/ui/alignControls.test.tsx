// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

import { activeLayer, type PathData, type PathNode } from '@/domain'
import { AlignControls } from '@/features/editor/rightPanel/components/AlignControls'
import {
  alignBlocks,
  readBlockSelection,
  spaceBlocks,
} from '@/features/common/transform/utils/contourBlocks'
import type { AlignTarget } from '@/features/common/transform/utils/transformGeometry'
import i18n from '@/i18n'
import { measureInk } from '@/lib/curves/inkBox'
import { makePath, off, on, quad } from '@/lib/curves/testOutlines'
import { drawStroke } from '@/lib/strokes/reshapeStroke'
import { getArea, getStroke } from '@/lib/strokes/stroke'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const box = (
  id: string,
  [x1, y1, x2, y2]: [number, number, number, number],
  isHole = false
) => {
  const nodes = [on(x1, y1), on(x2, y1), on(x2, y2), on(x1, y2)]
  return makePath(isHole ? nodes.reverse() : nodes, true, id)
}
const TARGETS: AlignTarget[] = [
  'left',
  'centerX',
  'right',
  'top',
  'middleY',
  'bottom',
]
const keysOf = ({ id, nodes }: PathData) =>
  nodes.map((node) => `${id}:${node.id}`)
const placesOf = ({ nodes }: PathData) => nodes.map(({ x, y }) => ({ x, y }))
const shifted = (path: PathData, x: number, y: number) =>
  placesOf(path).map((place) => ({ x: place.x + x, y: place.y + y }))

const glyphNow = () => useStore.getState().fontData!.glyphs['g']!
const pathNow = (id: string) =>
  activeLayer(glyphNow()).paths.find((path) => path.id === id)!
const placesNow = (id: string) => placesOf(pathNow(id))

function Controls() {
  const glyph = useStore((state) => state.fontData!.glyphs['g']!)
  const selected = useStore((state) => state.selectedNodeIds)
  const layer = activeLayer(glyph)
  return (
    <AlignControls
      selection={readBlockSelection(layer.paths, selected)}
      advance={layer.metrics.width}
      onMove={(updates) =>
        updates.length > 0 &&
        useStore.getState().updateNodePositions('g', updates)
      }
    />
  )
}

const layerOf = (id: string, paths: PathData[]) => ({
  id,
  name: id,
  type: 'master' as const,
  associatedMasterId: id,
  paths,
  componentRefs: [
    {
      id: 'c',
      glyphId: 'other',
      x: 5,
      y: 6,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
    },
  ],
  anchors: [],
  guidelines: [],
  metrics: { width: 1000, lsb: 0, rsb: 0 },
})

const open = (paths: PathData[], selected: string[]) => {
  useStore.getState().loadProjectState('p', 'P', {
    unitsPerEm: 1000,
    lineMetricsHorizontalLayout: {
      ascender: { value: 880 },
      descender: { value: -120 },
    },
    glyphs: {
      g: {
        id: 'g',
        name: 'g',
        unicodes: ['4E00'],
        activeLayerId: 'thin',
        layerOrder: ['thin', 'bold'],
        layers: {
          thin: layerOf('thin', paths),
          bold: layerOf('bold', structuredClone(paths)),
        },
      },
    },
  })
  act(() => useStore.getState().setSelectedNodeIds(selected))
  renderWithProviders(<Controls />)
}
const button = (key: string) =>
  screen.getByRole<HTMLButtonElement>('button', { name: i18n.t(key) })
const press = (key: string) => fireEvent.click(button(key))

beforeEach(() => useStore.temporal.getState().clear())
afterEach(cleanup)

describe('aligning', () => {
  it('moves whole contours as blocks, in one step and one master', () => {
    const paths = [
      box('one', [100, 600, 700, 660]),
      box('two', [250, 300, 500, 380]),
    ]
    open(paths, paths.flatMap(keysOf))
    press('editor.alignLeft')
    expect(placesNow('one')).toEqual(placesOf(paths[0]!))
    expect(placesNow('two')).toEqual(shifted(paths[1]!, -150, 0))
    expect(placesOf(glyphNow().layers!['bold']!.paths[1]!)).toEqual(
      placesOf(paths[1]!)
    )
    expect(activeLayer(glyphNow()).componentRefs[0]).toMatchObject({
      x: 5,
      y: 6,
    })
    act(() => useStore.temporal.getState().undo())
    expect(placesNow('two')).toEqual(placesOf(paths[1]!))
  })

  it.each([
    ['editor.alignRight', 200, 0],
    ['editor.alignCenterX', 25, 0],
    ['editor.alignTop', 0, 280],
    ['editor.alignMiddleY', 0, 140],
    ['editor.alignBottom', 0, 0],
  ])('%s', (key, x, y) => {
    const paths = [
      box('one', [100, 300, 700, 660]),
      box('two', [250, 300, 500, 380]),
    ]
    open(paths, paths.flatMap(keysOf))
    press(key)
    expect(placesNow('one')).toEqual(placesOf(paths[0]!))
    expect(placesNow('two')).toEqual(shifted(paths[1]!, x, y))
  })

  it('takes the hole of an outline along, selected or not', () => {
    const paths = [
      box('bar', [100, 700, 900, 760]),
      box('hole', [360, 160, 540, 340], true),
      box('outer', [300, 100, 600, 400]),
    ]
    open(paths, [...keysOf(paths[0]!), ...keysOf(paths[2]!)])
    press('editor.alignLeft')
    expect(placesNow('outer')).toEqual(shifted(paths[2]!, -200, 0))
    expect(placesNow('hole')).toEqual(shifted(paths[1]!, -200, 0))
  })

  it('still puts loose points on one line', () => {
    const paths = [box('one', [100, 100, 700, 660])]
    const [low, , high] = keysOf(paths[0]!)
    open(paths, [low!, high!])
    press('editor.alignLeft')
    expect(placesNow('one')[2]).toEqual({ x: 100, y: 660 })
    expect(placesNow('one')[1]).toEqual({ x: 700, y: 100 })
  })

  it('lines a contour up with a loose point', () => {
    const paths = [
      box('one', [100, 600, 700, 660]),
      box('two', [250, 300, 500, 380]),
    ]
    open(paths, [keysOf(paths[0]!)[0]!, ...keysOf(paths[1]!)])
    press('editor.alignLeft')
    expect(placesNow('one')).toEqual(placesOf(paths[0]!))
    expect(placesNow('two')).toEqual(shifted(paths[1]!, -150, 0))
  })

  it('goes by the curve, also with quadratic curves', () => {
    const round = makePath(
      [quad(200, 100), off(100, 200), quad(200, 300), off(300, 200)],
      true,
      'round'
    )
    const paths = [round, box('two', [400, 300, 500, 380])]
    open(paths, paths.flatMap(keysOf))
    expect(measureInk([round])).toEqual({
      xMin: 150,
      yMin: 100,
      xMax: 250,
      yMax: 300,
    })
    press('editor.alignLeft')
    expect(placesNow('two')).toEqual(shifted(paths[1]!, -250, 0))
  })

  it('keeps an open path in shape and a stroke a stroke', () => {
    const line = makePath([on(300, 100), on(400, 200)], false, 'line')
    const stroke = drawStroke(
      { id: 'stroke', closed: true, nodes: [] },
      {
        line: [
          { x: 120, y: 500, kind: 'oncurve' },
          { x: 420, y: 540, kind: 'oncurve' },
        ],
        weight: { x: 40, y: 40 },
        cut: 'square',
        startWeight: 100,
        endWeight: 100,
      },
      'cubic'
    )!
    open([line, stroke], [line, stroke].flatMap(keysOf))
    press('editor.alignRight')
    expect(getStroke(pathNow('stroke'))).not.toBeNull()
    const [a, b] = placesNow('line')
    expect([b!.x - a!.x, b!.y - a!.y]).toEqual([100, 100])
    expect(Math.abs(b!.x - measureInk([pathNow('stroke')]).xMax)).toBeLessThan(
      1
    )
  })

  const applied = (paths: PathData[], keys: string[], target: AlignTarget) => {
    const places = new Map(
      alignBlocks(readBlockSelection(paths, keys), target).map((update) => [
        `${update.pathId}:${update.nodeId}`,
        update.newPos,
      ])
    )
    return paths.map((path) => ({
      ...path,
      nodes: path.nodes.map((node) => ({
        ...node,
        ...places.get(`${path.id}:${node.id}`),
      })),
    }))
  }

  it('changes nothing the second time where a curve ends between units', () => {
    const curved = makePath(
      [on(300, 0), off(501, 100), quad(300, 200)],
      true,
      'curved'
    )
    const paths = [curved, box('two', [50, 300, 400, 380])]
    open(paths, paths.flatMap(keysOf))
    useStore.temporal.getState().clear()
    for (let time = 0; time < 5; time += 1) press('editor.alignRight')
    expect(placesNow('curved')).toEqual(placesOf(curved))
    expect(useStore.temporal.getState().pastStates).toHaveLength(0)
  })

  it('changes nothing the second time where centres are half units', () => {
    const paths = [box('one', [0, 0, 101, 60]), box('two', [50, 200, 150, 260])]
    open(paths, paths.flatMap(keysOf))
    useStore.temporal.getState().clear()
    press('editor.alignCenterX')
    const places = [placesNow('one'), placesNow('two')]
    press('editor.alignCenterX')
    expect([placesNow('one'), placesNow('two')]).toEqual(places)
    expect(useStore.temporal.getState().pastStates).toHaveLength(1)
  })

  // Or one could become the hole of another once they are aligned.
  const runsOneWay = (nodes: PathNode[]) =>
    makePath(getArea(nodes) < 0 ? nodes.reverse() : nodes)

  it.each(TARGETS)('settles at once for any contours: %s', (target) => {
    let seed = 7
    const random = (size: number) => {
      seed = (seed * 16807) % 2147483647
      return seed % size
    }
    for (let run = 0; run < 150; run += 1) {
      const isFine = run % 3 === 0
      const place = () => random(900) + (isFine ? random(10) / 10 : 0)
      const paths = Array.from({ length: 2 + random(4) }, () =>
        runsOneWay([
          on(place(), place()),
          off(place(), place()),
          quad(place(), place()),
          off(place(), place()),
          off(place(), place()),
          quad(place(), place()),
        ])
      )
      const keys = paths.flatMap(keysOf).slice(random(2) * 3)
      const once = applied(paths, keys, target)
      expect(applied(once, keys, target)).toEqual(once)
    }
  })

  it('puts a contour with decimals on the line', () => {
    const paths = [
      box('one', [100, 0, 700, 60]),
      box('two', [250.5, 200, 350.5, 260]),
    ]
    open(paths, paths.flatMap(keysOf))
    press('editor.alignLeft')
    expect(placesNow('two')).toEqual(placesOf(box('', [100, 200, 200, 260])))
  })

  it('levels a line of two points that is all there is', () => {
    const line = makePath([on(100, 100), on(400, 130)], false, 'line')
    open([line], keysOf(line))
    expect(screen.queryByText(i18n.t('editor.alignSingleContour'))).toBeNull()
    expect(screen.getByText(i18n.t('editor.spacingNeedsThree'))).toBeTruthy()
    press('editor.alignTop')
    expect(placesNow('line')).toEqual([
      { x: 100, y: 130 },
      { x: 400, y: 130 },
    ])
  })

  it('says why a single contour cannot be aligned', () => {
    const paths = [box('one', [100, 600, 700, 660])]
    open(paths, paths.flatMap(keysOf))
    expect(button('editor.alignLeft').disabled).toBe(true)
    expect(screen.getByText(i18n.t('editor.alignSingleContour'))).toBeTruthy()
  })
})

describe('centring in the body', () => {
  it('moves all that is selected together', () => {
    const paths = [
      box('one', [100, 600, 700, 660]),
      box('two', [250, 300, 500, 380]),
    ]
    open(paths, paths.flatMap(keysOf))
    press('editor.centerInWidth')
    press('editor.centerInHeight')
    expect(placesNow('one')).toEqual(shifted(paths[0]!, 100, -100))
    expect(placesNow('two')).toEqual(shifted(paths[1]!, 100, -100))
  })

  it('changes nothing the second time', () => {
    const paths = [box('one', [100, 600, 701, 660])]
    open(paths, paths.flatMap(keysOf))
    press('editor.centerInWidth')
    const centred = placesNow('one')
    const steps = useStore.temporal.getState().pastStates.length
    press('editor.centerInWidth')
    expect(placesNow('one')).toEqual(centred)
    expect(useStore.temporal.getState().pastStates).toHaveLength(steps)
  })

  it('needs whole contours', () => {
    const paths = [box('one', [100, 600, 700, 660])]
    open(paths, keysOf(paths[0]!).slice(0, 2))
    expect(button('editor.centerInWidth').disabled).toBe(true)
    expect(screen.getByText(i18n.t('editor.alignNeedsWhole'))).toBeTruthy()
  })
})

describe('evening the space between strokes', () => {
  const ROWS = () => [
    box('low', [100, 0, 900, 60]),
    box('middle', [200, 100, 800, 160]),
    box('high', [100, 640, 900, 700]),
  ]

  it('moves the inner stroke in one step, in the shown master only', () => {
    const paths = ROWS()
    open(paths, paths.flatMap(keysOf))
    useStore.temporal.getState().clear()
    press('editor.spaceEvenlyY')
    expect(placesNow('middle')).toEqual(shifted(paths[1]!, 0, 220))
    expect(placesNow('low')).toEqual(placesOf(paths[0]!))
    expect(placesNow('high')).toEqual(placesOf(paths[2]!))
    expect(placesOf(glyphNow().layers!['bold']!.paths[1]!)).toEqual(
      placesOf(paths[1]!)
    )
    expect(screen.getByText(i18n.t('editor.spacingIsEvenY'))).toBeTruthy()

    press('editor.spaceEvenlyY')
    expect(useStore.temporal.getState().pastStates).toHaveLength(1)
    act(() => useStore.temporal.getState().undo())
    expect(placesNow('middle')).toEqual(placesOf(paths[1]!))
  })

  it('keeps a stroke a stroke and takes a hole along', () => {
    const [low, , high] = ROWS()
    const stroke = drawStroke(
      { id: 'stroke', closed: true, nodes: [] },
      {
        line: [
          { x: 200, y: 100, kind: 'oncurve' },
          { x: 800, y: 100, kind: 'oncurve' },
        ],
        weight: { x: 40, y: 40 },
        cut: 'square',
        startWeight: 100,
        endWeight: 100,
      },
      'cubic'
    )!
    const ring = [
      box('hole', [240, 240, 760, 360], true),
      box('ring', [200, 200, 800, 400]),
    ]
    const paths = [low!, stroke, ...ring, high!]
    open(paths, [low!, stroke, ring[1]!, high!].flatMap(keysOf))
    press('editor.spaceEvenlyY')
    // 340 of white in three gaps.
    expect(getStroke(pathNow('stroke'))!.line[0]!.y).toBe(193)
    expect(placesNow('ring')).toEqual(shifted(ring[1]!, 0, 127))
    expect(placesNow('hole')).toEqual(shifted(ring[0]!, 0, 127))
  })

  it('is off with a reason when it does not apply', () => {
    const paths = ROWS()
    open(paths, paths.flatMap(keysOf))
    expect(button('editor.spaceEvenlyY').disabled).toBe(false)
    expect(button('editor.spaceEvenlyX').disabled).toBe(true)
    // A tooltip would cover the reason below.
    expect(button('editor.spaceEvenlyY').dataset.scope).toBe('tooltip')
    expect(button('editor.spaceEvenlyX').dataset.scope).toBeUndefined()
    act(() =>
      useStore.getState().setSelectedNodeIds(paths.slice(1).flatMap(keysOf))
    )
    expect(button('editor.spaceEvenlyY').disabled).toBe(true)
    expect(screen.getByText(i18n.t('editor.spacingNeedsThree'))).toBeTruthy()
    act(() =>
      useStore
        .getState()
        .setSelectedNodeIds([...paths.flatMap(keysOf)].slice(1))
    )
    expect(button('editor.spaceEvenlyY').disabled).toBe(true)
    expect(screen.getByText(i18n.t('editor.alignNeedsWhole'))).toBeTruthy()
  })

  it('moves dots side by side together, and only then calls it even', () => {
    const paths = [
      box('low', [50, 0, 950, 60]),
      box('left', [200, 100, 280, 200]),
      box('right', [700, 100, 780, 200]),
      box('high', [100, 600, 900, 660]),
    ]
    open(paths, paths.flatMap(keysOf))
    press('editor.spaceEvenlyY')
    expect(placesNow('left')).toEqual(shifted(paths[1]!, 0, 180))
    expect(placesNow('right')).toEqual(shifted(paths[2]!, 0, 180))
    expect(screen.getByText(i18n.t('editor.spacingIsEvenY'))).toBeTruthy()
  })

  it('does not call it even beside a gap that has to stay', () => {
    const paths = [...ROWS(), box('dot', [450, 720, 520, 790])]
    open(paths, paths.flatMap(keysOf))
    press('editor.spaceEvenlyY')
    expect(placesNow('middle')).toEqual(shifted(paths[1]!, 0, 220))
    expect(screen.queryByText(i18n.t('editor.spacingIsEvenY'))).toBeNull()
    expect(screen.getByText(i18n.t('editor.spacingIsSettledY'))).toBeTruthy()
  })

  it('says that joined strokes stay together', () => {
    const paths = [
      box('low', [100, 0, 900, 60]),
      box('post', [470, 40, 530, 660]),
      box('high', [100, 640, 900, 700]),
    ]
    open(paths, paths.flatMap(keysOf))
    expect(button('editor.spaceEvenlyY').disabled).toBe(true)
    expect(screen.getByText(i18n.t('editor.spacingJoined'))).toBeTruthy()
  })

  it('settles at once for slanted and curved strokes', () => {
    let seed = 3
    const random = (size: number) => {
      seed = (seed * 16807) % 2147483647
      return seed % size
    }
    const evened = (paths: PathData[]) => {
      const { updates } = spaceBlocks(
        readBlockSelection(paths, paths.flatMap(keysOf)),
        'y'
      )
      const places = new Map(
        updates?.map(({ pathId, nodeId, newPos }) => [
          `${pathId}:${nodeId}`,
          newPos,
        ])
      )
      return paths.map((path) => ({
        ...path,
        nodes: path.nodes.map((node) => ({
          ...node,
          ...places.get(`${path.id}:${node.id}`),
        })),
      }))
    }
    for (let run = 0; run < 200; run += 1) {
      const paths = Array.from({ length: 3 + random(4) }, (_, index) => {
        const [y, rise] = [index * 140 + random(60), random(50)]
        const fine = run % 3 === 0 ? 0.3 : 0
        return makePath([
          on(random(200), y + fine),
          off(400, y + random(40)),
          quad(800 + random(100), y + rise),
          on(800 + random(100), y + rise + 40),
          on(random(200), y + 40 + fine),
        ])
      })
      const once = evened(paths)
      expect(evened(once)).toEqual(once)
    }
  })
})
