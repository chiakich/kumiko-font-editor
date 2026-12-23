import opentype from 'opentype.js'
import { pickOutlineKind } from '@/lib/strokes/reshapeStroke'
import { loadPyodide } from 'pyodide'
import { expect, it, vi } from 'vitest'
import type { GlyphData, PathNode } from '@/domain'
import { readFontTables } from '@/lib/fontFormats/cmapTable'
import { getQuadraticControls } from '@/lib/fontFormats/cubicToQuadratic'
import {
  buildExportSfntBuffer,
  exportGlyphListAsBinary,
  importBinaryFontFile,
} from '@/lib/fontFormats/fontBinaryFormat'
import { FONTTOOLS_COMPILER_PYTHON } from '@/lib/openTypeFeatures/fontToolsCompilerPython'
import { shapeTextWithHarfBuzz } from '@/lib/openTypeFeatures/shapeTextWithHarfBuzz'

// Starting fontTools takes seconds on slow machines.
vi.setConfig({ testTimeout: 30_000 })

type Drawn = [x: number, y: number, segment?: 'cubic' | 'quadratic']

const makeGlyph = (
  id: string,
  character: string,
  contours: Drawn[][],
  origin?: number
) =>
  ({
    id,
    name: id,
    unicodes: [character.codePointAt(0)!.toString(16).padStart(4, '0')],
    activeLayerId: 'L',
    layerOrder: ['L'],
    layers: {
      L: {
        id: 'L',
        name: 'Regular',
        type: 'master',
        associatedMasterId: 'L',
        paths: contours.map((contour, at) => ({
          id: `p${at}`,
          closed: true,
          nodes: contour.map(([x, y, segment], index) => ({
            id: `n${at}-${index}`,
            x,
            y,
            ...(segment === undefined
              ? { kind: 'offcurve' }
              : { kind: 'oncurve', segmentType: segment }),
          })) as PathNode[],
        })),
        componentRefs: [],
        anchors: [],
        guidelines: [],
        metrics: { width: 1000, lsb: 0, rsb: 0 },
        verticalMetrics: origin === undefined ? undefined : { origin },
      },
    },
  }) as unknown as GlyphData

const makeCircle = (radius: number, turn: 1 | -1): Drawn[] => {
  const handle = radius * 0.552
  const at = (x: number, y: number, segment?: 'cubic'): Drawn => [
    500 + x,
    400 + y * turn,
    segment,
  ]
  return [
    at(radius, 0, 'cubic'),
    at(radius, handle),
    at(handle, radius),
    at(0, radius, 'cubic'),
    at(-handle, radius),
    at(-radius, handle),
    at(-radius, 0, 'cubic'),
    at(-radius, -handle),
    at(-handle, -radius),
    at(0, -radius, 'cubic'),
    at(handle, -radius),
    at(radius, -handle),
  ]
}

const RING = makeGlyph('ring', 'o', [makeCircle(400, 1), makeCircle(300, -1)])
const QUADRATIC = makeGlyph('drop', 'd', [
  [
    [100, 0, 'quadratic'],
    [100, 500],
    [600, 500, 'quadratic'],
    [600, 0],
  ],
])
const fontData = { unitsPerEm: 1000 }

const exportAs = async (format: 'ttf' | 'otf', glyphs: GlyphData[]) =>
  (await exportGlyphListAsBinary({ fontData, glyphs, format })).arrayBuffer()

const getArea = (commands: opentype.PathCommand[]) => {
  let area = 0
  let start = { x: 0, y: 0 }
  let from = start
  const goTo = (to: { x: number; y: number }) => {
    area += (from.x * to.y - to.x * from.y) / 2
    from = to
  }
  for (const command of commands) {
    if (command.type === 'M') {
      start = command
      from = command
    } else if (command.type === 'Z') {
      goTo(start)
    } else {
      if (command.type === 'Q') goTo({ x: command.x1, y: command.y1 })
      goTo(command)
    }
  }
  return area
}

const getPointCount = (font: ArrayBuffer, glyphId: number) => {
  const tables = readFontTables(font)
  const view = (tag: string) => {
    const bytes = tables.get(tag)!
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
  const at = view('loca').getUint32(glyphId * 4)
  const contours = view('glyf').getInt16(at)
  return view('glyf').getUint16(at + 10 + (contours - 1) * 2) + 1
}

it.each([
  [
    [500, 0, 776, 0, 1000, 224, 1000, 500],
    [
      [603.5, 0],
      [784.729, 77.729],
      [922.271, 215.271],
      [1000, 396.5],
    ],
  ],
  [
    [0, 0, 300, 0, -200, 10, 100, 10],
    [
      [56.25, 0],
      [101.339, 0.843],
      [99.554, 2.271],
      [69.643, 4.051],
      [30.357, 5.949],
      [0.446, 7.729],
      [-1.339, 9.157],
      [43.75, 10],
    ],
  ],
])('fits curves as cu2qu does', (curve, expected) => {
  const [p0, p1, p2, p3] = [0, 2, 4, 6].map((at) => ({
    x: curve[at],
    y: curve[at + 1],
  }))
  const controls = getQuadraticControls([p0, p1, p2, p3], 1)
  const thousandth = (value: number) => Math.round(value * 1000) / 1000
  expect(controls.map(({ x, y }) => [x, y].map(thousandth))).toEqual(expected)
})

it('writes TrueType outlines to a .ttf file only', async () => {
  const ttf = await exportAs('ttf', [RING])
  expect(new DataView(ttf).getUint32(0)).toBe(0x00010000)
  const tables = readFontTables(ttf)
  expect([...tables.keys()]).toEqual(
    expect.arrayContaining(['glyf', 'loca', 'gasp'])
  )
  expect(tables.has('CFF ')).toBe(false)
  expect(tables.has('KmkN')).toBe(false)

  const otf = readFontTables(await exportAs('otf', [RING]))
  expect(otf.has('CFF ')).toBe(true)
  expect(otf.has('glyf')).toBe(false)
})

it('fills shapes clockwise and keeps their size', async () => {
  const font = opentype.parse(await exportAs('ttf', [RING, QUADRATIC]))
  for (const letter of ['o', 'd']) {
    const { commands } = font.charToGlyph(letter).path as opentype.Path
    expect(commands.some(({ type }) => type === 'C')).toBe(false)
    expect(getArea(commands)).toBeLessThan(0)
  }
  const { x1, y1, x2, y2 } = font.charToGlyph('o').getBoundingBox()
  expect([x1, y1, x2, y2].map(Math.round)).toEqual([100, 0, 900, 800])
  expect(font.charToGlyph('o').leftSideBearing).toBe(100)
  expect(font.charToGlyph('o').name).toBe('ring')
})

it('keeps quadratic curves as they are', async () => {
  const file = new File([await exportAs('ttf', [QUADRATIC])], 'a.ttf')
  const { fontData: read } = await importBinaryFontFile(file)
  const [path] = read.glyphs.drop.layers!['public.default'].paths
  const drawn = QUADRATIC.layers!.L.paths[0].nodes
  expect(path.nodes.map(({ x, y }) => `${x},${y}`).sort()).toEqual(
    drawn.map(({ x, y }) => `${x},${y}`).sort()
  )
  // Known from the curves, as settings would be written into a UFO.
  expect(read.settings).toBeUndefined()
  expect(pickOutlineKind([], read)).toBe('quadratic')
})

it('leaves out points that TrueType implies', async () => {
  const wave = makeGlyph('wave', 'w', [
    [
      [0, 0, 'quadratic'],
      [100, 200],
      [200, 200, 'quadratic'],
      [300, 200],
      [400, 0, 'quadratic'],
    ],
  ])
  expect(getPointCount(await exportAs('ttf', [wave]), 1)).toBe(4)
})

it('replaces only the names that the font cannot hold', async () => {
  const names = ['a.alt', '_part.亻', 'glyph00002', 'my part']
  const glyphs = names.map((name, at) =>
    makeGlyph(name, String.fromCharCode(97 + at), [])
  )
  const font = opentype.parse(await exportAs('ttf', glyphs))
  expect([1, 2, 3, 4].map((index) => font.glyphs.get(index).name)).toEqual([
    'a.alt',
    'glyph00002_',
    'glyph00002',
    'glyph00004',
  ])
})

it('shapes with features and leaves glyphs in place in vertical text', async () => {
  const glyphs = [
    RING,
    QUADRATIC,
    makeGlyph(
      'corner',
      '「',
      [
        [
          [500, 800],
          [500, 300],
          [900, 300],
        ].map(([x, y]) => [x, y, 'quadratic']),
      ],
      700
    ),
  ]
  const sfnt = buildExportSfntBuffer({
    fontData,
    glyphs,
    hasTrueTypeOutlines: true,
  })
  expect(readFontTables(sfnt).has('vmtx')).toBe(true)
  expect(readFontTables(sfnt).has('VORG')).toBe(false)
  const pyodide = await loadPyodide()
  await pyodide.loadPackage('fonttools')
  pyodide.runPython(FONTTOOLS_COMPILER_PYTHON)
  pyodide.FS.writeFile('/tmp/in.ttf', new Uint8Array(sfnt))
  pyodide.FS.writeFile('/tmp/a.fea', 'feature ss01 { sub ring by drop; } ss01;')
  pyodide.runPython(
    `result = kumiko_compile_fea('/tmp/in.ttf', '/tmp/a.fea', '/tmp/out.ttf', ['GSUB'])
assert result['ok'], result['rawCompilerOutput']
font = TTFont('/tmp/out.ttf')
assert font.getGlyphOrder() == ['.notdef', 'ring', 'drop', 'corner']
counts = font['maxp'].maxPoints, font['maxp'].maxContours
font['maxp'].recalc(font)
assert counts == (font['maxp'].maxPoints, font['maxp'].maxContours)`
  )
  const compiled = new Uint8Array(
    pyodide.FS.readFile('/tmp/out.ttf') as Uint8Array
  ).buffer
  const across = await shapeTextWithHarfBuzz(compiled, 'o', {
    features: ['+ss01'],
    includeGlyphShapes: true,
  })
  expect(across.glyphs[0]).toMatchObject({ glyphName: 'drop', xAdvance: 1000 })
  const down = await shapeTextWithHarfBuzz(compiled, '「', { direction: 'ttb' })
  expect(down.glyphs[0]).toMatchObject({ yAdvance: -1000, yOffset: -700 })
})
