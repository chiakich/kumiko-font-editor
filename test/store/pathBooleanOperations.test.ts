import '@/lib/registerPaper'
import { afterEach, describe, expect, it } from 'vitest'
import type { GlyphData, PathData } from '@/domain'
import {
  buildBooleanOperationPaths,
  type PathBooleanOperation,
} from '@/lib/pathBooleanOperations'
import { useStore } from '@/store'

type Point = [x: number, y: number]
type Contour = Point[]

const box = (x1: number, y1: number, x2: number, y2: number): Contour => [
  [x1, y1],
  [x2, y1],
  [x2, y2],
  [x1, y2],
]
const hole = (...corners: Parameters<typeof box>) => box(...corners).reverse()

const toPath = (contour: Contour, index: number): PathData => ({
  id: `p${index}`,
  closed: true,
  nodes: contour.map(([x, y], node) => ({
    id: `p${index}n${node}`,
    x,
    y,
    kind: 'oncurve',
    segmentType: 'line',
  })),
})
const toContour = ({ nodes }: PathData): Contour =>
  nodes.map(({ x, y }) => [x, y])

const combine = (contours: Contour[], operation: PathBooleanOperation) =>
  buildBooleanOperationPaths(contours.map(toPath), operation).map(toContour)

const windingAt = (contours: Contour[], [x, y]: Point) => {
  let winding = 0
  for (const contour of contours) {
    contour.forEach(([x1, y1], index) => {
      const [x2, y2] = contour[(index + 1) % contour.length]
      const side = (x2 - x1) * (y - y1) - (x - x1) * (y2 - y1)
      if (y1 <= y && y2 > y && side > 0) winding += 1
      if (y1 > y && y2 <= y && side < 0) winding -= 1
    })
  }
  return winding
}

const isNearEdge = (contours: Contour[], [x, y]: Point) =>
  contours.some((contour) =>
    contour.some(([x1, y1], index) => {
      const [x2, y2] = contour[(index + 1) % contour.length]
      const [dx, dy] = [x2 - x1, y2 - y1]
      const along = ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)
      const t = Math.max(0, Math.min(1, along))
      return Math.hypot(x1 + t * dx - x, y1 + t * dy - y) < 2.5
    })
  )

// Every point of the result has to be filled as wanted, by one contour turn in
// the direction of the font.
const expectInk = (
  result: Contour[],
  sources: Contour[],
  isWanted: (point: Point) => boolean,
  direction: 1 | -1
) => {
  const wrong: Point[] = []
  for (let x = -50; x < 1050; x += 13) {
    for (let y = -50; y < 1050; y += 13) {
      const point: Point = [x + 0.37, y + 0.41]
      if (
        windingAt(result, point) !== (isWanted(point) ? direction : 0) &&
        !isNearEdge([...sources, ...result], point)
      ) {
        wrong.push(point)
      }
    }
  }
  expect(wrong).toEqual([])
}

const backwards = (contours: Contour[]) =>
  contours.map((contour) => [...contour].reverse())

const BOX = [box(100, 0, 900, 800), hole(200, 100, 800, 700)]

const GLYPHS: Record<string, Contour[]> = {
  口: BOX,
  回: [...BOX, box(300, 200, 700, 600), hole(400, 300, 600, 500)],
  田: [
    box(100, 0, 900, 800),
    hole(200, 100, 450, 350),
    hole(550, 100, 800, 350),
    hole(200, 450, 450, 700),
    hole(550, 450, 800, 700),
  ],
  '口 with a stroke through it': [...BOX, box(450, 0, 550, 900)],
  'two overlapping rings': [
    ...BOX,
    box(500, 400, 1000, 1000),
    hole(600, 500, 900, 900),
  ],
  'holes stored first': [
    hole(200, 100, 800, 700),
    box(100, 0, 900, 800),
    box(0, 300, 1000, 400),
  ],
  'a hole that sticks out': [box(100, 0, 700, 800), hole(200, 100, 800, 700)],
  'a hole running the wrong way': [
    box(100, 0, 900, 800),
    box(200, 100, 800, 700),
  ],
}

describe('uniting contours', () => {
  it.each(Object.entries(GLYPHS))('keeps the ink of %s', (_, contours) => {
    for (const [direction, source] of [
      [1, contours],
      [-1, backwards(contours)],
    ] as const) {
      expectInk(
        combine(source, 'union'),
        source,
        (point) => windingAt(source, point) !== 0,
        direction
      )
    }
  })

  it('drops a hole that was filled already', () => {
    const filled = GLYPHS['a hole running the wrong way']
    expect(combine(filled, 'union')).toHaveLength(1)
  })

  it('keeps the ink of random overlapping rings', () => {
    let seed = 7
    const random = (from: number, to: number) => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return from + (seed / 2 ** 32) * (to - from)
    }
    for (let round = 0; round < 40; round += 1) {
      // Half of them meet edge to edge.
      const step = round % 2 === 0 ? 50 : 1
      const snap = (value: number) => Math.round(value / step) * step
      const contours = Array.from({ length: 4 }, () => {
        const [x, y] = [snap(random(200, 800)), snap(random(200, 800))]
        const [w, h] = [snap(random(100, 200)), snap(random(100, 200))]
        return [
          box(x - w, y - h, x + w, y + h),
          hole(x - w + 50, y - h + 50, x + w - 50, y + h - 50),
        ]
      }).flat()
      expectInk(
        combine(contours, 'union'),
        contours,
        (point) => windingAt(contours, point) !== 0,
        1
      )
    }
  })
})

describe('combining shapes with holes', () => {
  const bar = box(0, 350, 1000, 450)
  const isIn = (contours: Contour[], point: Point) =>
    windingAt(contours, point) !== 0

  it.each([
    ['subtract', (point: Point) => isIn(BOX, point) && !isIn([bar], point)],
    ['intersect', (point: Point) => isIn(BOX, point) && isIn([bar], point)],
    ['divide', (point: Point) => isIn(BOX, point)],
  ] as const)('%s takes a shape together with its hole', (operation, want) => {
    for (const [direction, turn] of [
      [1, (contours: Contour[]) => contours],
      [-1, backwards],
    ] as const) {
      const source = turn([...BOX, bar])
      expectInk(combine(source, operation), source, want, direction)
    }
  })

  it('takes away a ring and leaves what is inside it', () => {
    const plate = box(0, 0, 1000, 900)
    const source = [plate, ...BOX]
    expectInk(
      combine(source, 'subtract'),
      source,
      (point) => isIn([plate], point) && !isIn(BOX, point),
      1
    )
  })

  it('widens a counter with a box drawn over it', () => {
    const wider = box(150, 50, 850, 750)
    const source = [...BOX, wider]
    expectInk(
      combine(source, 'subtract'),
      source,
      (point) => isIn([box(100, 0, 900, 800)], point) && !isIn([wider], point),
      1
    )
  })

  it('cuts a hole with an inner contour of the same direction', () => {
    const source = GLYPHS['a hole running the wrong way']
    expectInk(
      combine(source, 'subtract'),
      source,
      (point) => isIn(BOX, point),
      1
    )
  })

  it('changes nothing when only one shape is selected', () => {
    for (const operation of ['subtract', 'intersect', 'divide'] as const) {
      expect(combine(BOX, operation)).toEqual([])
    }
  })
})

describe('applyPathBooleanOperation', () => {
  const store = () => useStore.getState()
  const drawnContours = () =>
    Object.values(store().fontData!.glyphs.A.layers!)[0].paths.map(toContour)
  const open = (contours: Contour[]) =>
    store().loadProjectState('p', 'P', {
      glyphs: {
        A: {
          id: 'A',
          name: 'A',
          activeLayerId: 'M',
          layerOrder: ['M'],
          layers: {
            M: {
              id: 'M',
              name: 'M',
              type: 'master',
              associatedMasterId: 'M',
              paths: contours.map(toPath),
              componentRefs: [],
              anchors: [],
              guidelines: [],
              metrics: { width: 1000, lsb: 0, rsb: 0 },
            },
          },
        } as unknown as GlyphData,
      },
    })
  afterEach(() => store().closeProjectState())

  it('takes the hole along when only its outline is selected', () => {
    const contours = [...BOX, box(450, 0, 550, 900), box(300, 300, 400, 400)]
    open(contours)
    const steps = useStore.temporal.getState().pastStates.length
    // The outline and the stroke, but neither the hole nor the dot inside.
    store().applyPathBooleanOperation('A', ['p0', 'p2'], 'union')

    expectInk(
      drawnContours(),
      contours,
      (point) => windingAt(contours, point) !== 0,
      1
    )
    expect(drawnContours()).toContainEqual(contours[3])
    expect(useStore.temporal.getState().pastStates).toHaveLength(steps + 1)
    useStore.temporal.getState().undo()
    expect(drawnContours()).toEqual(contours)
  })
})
