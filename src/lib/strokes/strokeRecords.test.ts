import { describe, expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { readStroke, withStroke, type Stroke } from '@/lib/strokes/stroke'
import { outlineStroke } from '@/lib/strokes/strokeOutline'
import {
  STROKES_KEY,
  attachStrokes,
  withStrokes,
} from '@/lib/strokes/strokeRecords'

const makeStroke = (x: number): Stroke => ({
  line: [
    { x, y: 300, kind: 'oncurve' },
    { x, y: 150, kind: 'offcurve' },
    { x: x - 60, y: 40, kind: 'offcurve' },
    { x: x - 200, y: 0, kind: 'oncurve', smooth: true },
  ],
  weight: { x: 70, y: 41.5 },
  cut: 'level',
  startWeight: 100,
  endWeight: 25,
})

const makePath = (id: string, x: number): PathData =>
  withStroke(
    { id, closed: true, nodes: [] },
    outlineStroke(makeStroke(x), { kind: 'cubic' })!,
    makeStroke(x)
  )

const plain = ({ id, closed, nodes }: PathData): PathData => ({
  id,
  closed,
  nodes,
})

const read = (paths: PathData[], library: Record<string, unknown> | null) =>
  attachStrokes(paths.map(plain), library?.[STROKES_KEY])

const moveNode = (path: PathData): PathData => ({
  ...path,
  nodes: path.nodes.map((node, index) =>
    index === 1 ? { ...node, x: node.x + 5 } : node
  ),
})

describe('strokes in font files', () => {
  it('reads what it writes', () => {
    const paths = [makePath('a', 300), plain(makePath('b', 500))]
    const library = withStrokes({ other: 1 }, paths)
    expect(library).toMatchObject({ other: 1 })
    expect(read(paths, JSON.parse(JSON.stringify(library)))).toEqual(paths)
  })

  it('finds the contour again when others came before it or it moved', () => {
    const path = makePath('a', 300)
    const library = withStrokes(null, [path])
    const moved = {
      ...path,
      nodes: path.nodes.map((node) => ({ ...node, x: node.x + 40 })),
    }
    const [first, second] = read(
      [{ id: 'new', closed: true, nodes: [] }, moved],
      library
    )
    expect(first!.stroke).toBeUndefined()
    expect(readStroke(second!)!.line[0]).toMatchObject({ x: 340, y: 300 })
  })

  it('ignores a centre line whose contour was changed elsewhere', () => {
    const path = makePath('a', 300)
    const library = withStrokes(null, [path])
    expect(read([moveNode(path)], library)[0]!.stroke).toBeUndefined()
  })

  it.each([
    ['nothing', 7],
    ['no list', { a: 1 }],
    ['other things', [null, 3, 'x', {}]],
  ])('ignores %s', (_, value) => {
    const paths = [makePath('a', 300)].map(plain)
    expect(attachStrokes(paths, value)).toBe(paths)
  })

  it.each([
    ['line', '1,2 3,nan'],
    ['line', '1,2'],
    ['line', '1,2 3,4h 5,6'],
    ['weightX', -4],
    ['weightX', 'much'],
    ['cut', 'wavy'],
    ['endWeight', 300],
    ['outline', 12],
    // Sound values that are not those the outline was made with.
    ['line', '0,0 900,900'],
    ['weightX', 71],
    ['cut', 'round'],
    ['startWeight', 90],
  ])('ignores a record with a damaged %s (%s)', (key, value) => {
    const path = makePath('a', 300)
    const [record] = withStrokes(null, [path])![STROKES_KEY] as object[]
    const paths = [plain(path)]
    expect(attachStrokes(paths, [{ ...record, [key]: value }])).toBe(paths)
    expect(attachStrokes(paths, [record])).toEqual([path])
  })

  it('leaves files without strokes alone', () => {
    const paths = [plain(makePath('a', 300))]
    const library = { other: 1 }
    expect(withStrokes(library, paths)).toBe(library)
    expect(withStrokes(null, paths)).toBeNull()
  })

  it('leaves records alone that say the same or that never fit', () => {
    const path = makePath('a', 300)
    const library = {
      [STROKES_KEY]: [
        ...(withStrokes(null, [path])![STROKES_KEY] as object[]),
        { from: 'elsewhere' },
      ],
    }
    expect(withStrokes(library, [path])).toBe(library)
    expect(withStrokes(library, read([moveNode(path)], library))).toBe(library)
  })

  it('takes a record out once its contour was changed or set free', () => {
    const path = makePath('a', 300)
    const library = withStrokes(null, [path])!
    expect(withStrokes(library, [moveNode(path)])).toBeNull()
    expect(withStrokes({ ...library, other: 1 }, [plain(path)])).toEqual({
      other: 1,
    })
  })
})
