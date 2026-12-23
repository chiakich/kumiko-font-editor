import { describe, expect, it } from 'vitest'
import type { PathData, PathNode } from '@/domain'
import { getPathsBounds } from '@/lib/components/componentAssembly'
import { fitPart } from '@/lib/components/partScaling'
import { measureStemWidths } from '@/lib/components/partScaling/stems'

type Curve = 'cubic' | 'quadratic'
// A third value marks a handle, or a node that ends a curve.
type NodeSpec = [number, number, ('off' | Curve)?]

const contour = (id: string, specs: NodeSpec[]): PathData => ({
  id,
  closed: true,
  nodes: specs.map(
    ([x, y, kind], index): PathNode =>
      kind === 'off'
        ? { id: `${id}-${index}`, x, y, kind: 'offcurve' }
        : {
            id: `${id}-${index}`,
            x,
            y,
            kind: 'oncurve',
            segmentType: kind ?? 'line',
          }
  ),
})

const box = (xMin: number, yMin: number, xMax: number, yMax: number) => ({
  xMin,
  yMin,
  xMax,
  yMax,
})

const bar = (
  id: string,
  xMin: number,
  yMin: number,
  xMax: number,
  yMax: number
) =>
  contour(id, [
    [xMin, yMin],
    [xMax, yMin],
    [xMax, yMax],
    [xMin, yMax],
  ])

const hole = (...args: Parameters<typeof bar>) => {
  const path = bar(...args)
  return { ...path, nodes: [...path.nodes].reverse() }
}

// 日: stems of 60, bars of 30.
const sun = () => [
  bar('outer', 100, 0, 500, 700),
  hole('lower', 160, 30, 440, 335),
  hole('upper', 160, 365, 440, 670),
]

// A stroke 60 wide and 560 long with round ends.
const pill = (degrees: number) => {
  const cos = Math.cos((degrees * Math.PI) / 180)
  const sin = Math.sin((degrees * Math.PI) / 180)
  const k = 16.6
  const specs: NodeSpec[] = [
    [0, -30],
    [500, -30],
    [500 + k, -30, 'off'],
    [530, -k, 'off'],
    [530, 0, 'cubic'],
    [530, k, 'off'],
    [500 + k, 30, 'off'],
    [500, 30, 'cubic'],
    [0, 30],
    [-k, 30, 'off'],
    [-30, k, 'off'],
    [-30, 0, 'cubic'],
    [-30, -k, 'off'],
    [-k, -30, 'off'],
    [0, -30, 'cubic'],
  ]
  return contour(
    'pill',
    specs.map(([x, y, kind]) => [x * cos - y * sin, x * sin + y * cos, kind])
  )
}

const boundsOf = (path: PathData) => getPathsBounds([path])!

const structureOf = (paths: PathData[]) =>
  paths.map((path) => [
    path.id,
    path.closed,
    path.nodes.map((node) => [
      node.id,
      node.kind,
      node.kind === 'oncurve' ? node.segmentType : null,
    ]),
  ])

describe('measureStemWidths', () => {
  it('measures vertical and horizontal strokes apart', () => {
    expect(measureStemWidths(sun())).toEqual({ x: 60, y: 30 })
  })

  it('does not depend on the contour direction', () => {
    const reversed = sun().map((path) => ({
      ...path,
      nodes: [...path.nodes].reverse(),
    }))
    expect(measureStemWidths(reversed)).toEqual({ x: 60, y: 30 })
  })

  it('returns null when nothing is drawn', () => {
    expect(measureStemWidths([])).toBeNull()
  })
})

describe('fitPart', () => {
  it.each([
    ['narrower', box(0, 0, 260, 700)],
    ['shorter', box(50, -100, 450, 320)],
    ['larger', box(0, 0, 640, 1000)],
    ['narrower and taller', box(0, 0, 280, 900)],
  ])('keeps stems and shares out the counters when %s', (_, target) => {
    const result = fitPart(sun(), target)
    const [outer, lower, upper] = result.paths.map(boundsOf)

    expect(outer).toEqual(target)
    expect(lower!.xMin - outer!.xMin).toBe(60)
    expect(outer!.xMax - lower!.xMax).toBe(60)
    expect(lower!.yMin - outer!.yMin).toBe(30)
    expect(upper!.yMin - lower!.yMax).toBe(30)
    expect(outer!.yMax - upper!.yMax).toBe(30)
    expect(
      Math.abs(upper!.yMax - upper!.yMin - (lower!.yMax - lower!.yMin))
    ).toBeLessThanOrEqual(1)
    expect(result.issues).toEqual([])
    expect(result.isTrusted).toBe(true)
  })

  it('leaves the outline as it is when the size stays', () => {
    const paths = sun()
    const { paths: fitted } = fitPart(paths, box(100, 0, 500, 700))
    expect(fitted).toEqual(paths)
  })

  it('only moves nodes and does not touch its input', () => {
    const paths = sun()
    const before = structuredClone(paths)
    const { paths: fitted } = fitPart(paths, box(0, 0, 300, 500))
    expect(structureOf(fitted)).toEqual(structureOf(paths))
    expect(paths).toEqual(before)
  })

  it('takes the weight of the surrounding glyph', () => {
    const { paths, issues } = fitPart(sun(), box(0, 0, 400, 700), {
      targetStems: { x: 48, y: 26 },
    })
    expect(measureStemWidths(paths)).toEqual({ x: 48, y: 26 })
    expect(issues).toEqual([])
  })

  it('keeps the weight of a slanted stroke', () => {
    const thicknessOf = ({ nodes }: PathData) => {
      const [a, b, c] = nodes as [PathNode, PathNode, PathNode]
      const length = Math.hypot(b.x - a.x, b.y - a.y)
      return Math.abs(
        ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / length
      )
    }
    const slanted = contour('slanted', [
      [0, 0],
      [400, 400],
      [358, 442],
      [-42, 42],
    ])
    const { paths } = fitPart([slanted], box(0, 0, 220, 442))
    expect(
      Math.abs(thicknessOf(paths[0]!) - thicknessOf(slanted))
    ).toBeLessThan(4)
  })

  it('keeps the size of a serif at the end of a bar', () => {
    const heightOf = (path: PathData) => path.nodes[3]!.y - path.nodes[4]!.y
    const serifed = contour('serifed', [
      [0, 0],
      [600, 0],
      [600, 30],
      [560, 90],
      [500, 30],
      [0, 30],
    ])
    const stem = bar('stem', 270, -500, 330, 0)
    const { paths } = fitPart([serifed, stem], box(0, -900, 600, 90))
    expect(heightOf(paths[0]!)).toBeGreaterThan(55)
    expect(heightOf(paths[0]!)).toBeLessThan(66)
  })

  it('keeps round terminals round', () => {
    const { paths, isTrusted } = fitPart([pill(0)], box(0, 0, 300, 60))
    const [start, end] = [paths[0]!.nodes[1]!, paths[0]!.nodes[4]!]
    expect(isTrusted).toBe(true)
    expect(end.x - start.x).toBeGreaterThanOrEqual(21)
    expect(end.x - start.x).toBeLessThanOrEqual(32)
  })

  it('keeps the round terminals of a slanted stroke', () => {
    const { paths, isTrusted } = fitPart([pill(45)], box(0, 0, 420, 260))
    const [start, tip, end] = [1, 4, 7].map((index) => paths[0]!.nodes[index]!)
    const width = Math.hypot(end!.x - start!.x, end!.y - start!.y)
    const middle = {
      x: (start!.x + end!.x) / 2,
      y: (start!.y + end!.y) / 2,
    }
    expect(isTrusted).toBe(true)
    expect(width).toBeGreaterThan(50)
    expect(
      Math.hypot(tip!.x - middle.x, tip!.y - middle.y) / width
    ).toBeGreaterThan(0.4)
  })

  it('reports terminals that the box pulls out of shape', () => {
    const { xMin, xMax, yMin, yMax } = boundsOf(pill(15))
    const target = box(0, 0, (xMax - xMin) * 0.8, (yMax - yMin) * 1.6)
    expect(fitPart([pill(15)], target).issues).toContain('distortedDetails')
  })

  it('handles TrueType curves without on-curve nodes', () => {
    const ring = (id: string, radius: number, isHole: boolean) => {
      const specs: NodeSpec[] = [
        [300 - radius, 300 - radius, 'off'],
        [300 + radius, 300 - radius, 'off'],
        [300 + radius, 300 + radius, 'off'],
        [300 - radius, 300 + radius, 'off'],
      ]
      return contour(id, isHole ? specs.reverse() : specs)
    }
    const paths = [ring('outer', 300, false), ring('inner', 240, true)]
    const result = fitPart(paths, box(0, 0, 400, 600))
    const stems = measureStemWidths(result.paths)!
    expect(result.issues).toEqual([])
    expect(structureOf(result.paths)).toEqual(structureOf(paths))
    expect(Math.abs(stems.x - 60)).toBeLessThan(4)
    expect(Math.abs(stems.y - 60)).toBeLessThan(4)
  })

  it('accepts strokes that overlap as separate contours', () => {
    const cross = [bar('h', 0, 270, 600, 300), bar('v', 270, 0, 330, 600)]
    const result = fitPart(cross, box(0, 0, 400, 400))
    expect(result.issues).toEqual([])
    expect(measureStemWidths(result.paths)).toEqual({ x: 60, y: 30 })
  })

  it('reports a box that leaves no room for the counters', () => {
    const result = fitPart(sun(), box(0, 0, 130, 700))
    expect(result.isTrusted).toBe(false)
    expect(result.issues).toContain('thinnedStems')
    expect(result.issues).not.toContain('crossing')
  })

  it('does not call a stray line a closed counter', () => {
    const stray = contour('stray', [
      [200, 10],
      [300, 10],
    ])
    const { issues } = fitPart([...sun(), stray], box(0, 0, 300, 700))
    expect(issues).not.toContain('flippedContour')
  })

  it('reports ratios beyond the tested range', () => {
    expect(fitPart(sun(), box(0, 0, 1200, 700)).issues).toContain(
      'extremeRatio'
    )
  })

  const comb = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      bar(`tooth-${index}`, index * 40, 0, index * 40 + 20, 700)
    )

  it('takes outlines of a few hundred points', () => {
    const { issues } = fitPart(comb(120), box(0, 0, 4000, 700))
    expect(issues).toEqual([])
  })

  it('still resizes larger outlines, but does not vouch for them', () => {
    const target = box(0, 0, 4000, 900)
    const { paths, issues, isTrusted } = fitPart(comb(130), target)
    expect(getPathsBounds(paths)).toEqual(target)
    expect(issues).toContain('manyNodes')
    expect(isTrusted).toBe(false)
  })

  it('does not measure strokes that would take seconds', () => {
    expect(measureStemWidths(comb(500))).toBeNull()
  })

  it.each([
    ['tooManyNodes', comb(501), box(0, 0, 16000, 700)],
    ['empty', [], box(0, 0, 100, 100)],
    ['invalidBox', sun(), box(0, 0, 0, 100)],
    ['invalidBox', sun(), box(0, 0, Number.NaN, 100)],
    [
      'openPath',
      [{ ...bar('open', 0, 0, 100, 30), closed: false }],
      box(0, 0, 50, 30),
    ],
  ])('returns the paths untouched and says why: %s', (issue, paths, target) => {
    const result = fitPart(paths, target)
    expect(result.paths).toBe(paths)
    expect(result.isTrusted).toBe(false)
    expect(result.issues).toEqual([issue])
  })
})
