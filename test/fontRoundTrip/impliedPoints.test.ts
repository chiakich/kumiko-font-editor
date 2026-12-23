import 'fake-indexeddb/auto'
import '@/lib/registerPaper'

import { Window } from 'happy-dom'
import opentype from 'opentype.js'
import { describe, expect, it } from 'vitest'
import type { GlyphLayerData, PathData } from '@/domain'
import { serializeClipboardPathsAsSvg } from '@/features/editor/canvas/utils/clipboardPaths'
import { packPaths } from '@/font/packPaths'
import { measureChange } from '@/lib/curves/testOutlines'
import { addImpliedPoints } from '@/domain/impliedPoints'
import { exportGlyphListAsBinary } from '@/lib/fontFormats/fontBinaryFormat'
import {
  importUfoWorkspaceEntries,
  type UfoWorkspaceEntry,
} from '@/lib/fontFormats/ufoFormat'
import { offsetGlyphPaths } from '@/lib/outlineOffset'
import { pathToPaperPath } from '@/lib/pathBooleanOperations'
import { getPaper } from '@/lib/paperRuntime'
import {
  computeInkArea,
  flattenContour,
} from '@/lib/qualityCheck/polygonGeometry'

const testWindow = new Window()
globalThis.DOMParser ??= testWindow.DOMParser as typeof globalThis.DOMParser
globalThis.Node ??= testWindow.Node as typeof globalThis.Node
globalThis.Element ??= testWindow.Element as typeof globalThis.Element

const NAME = 'Implied.ufo'
const plist = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0">${body}</plist>`
const glif = (name: string, unicode: string, points: string[]) => ({
  relativePath: `${NAME}/glyphs/${name}_.glif`,
  text: `<?xml version="1.0" encoding="UTF-8"?>
<glyph name="${name}" format="2"><advance width="600"/><unicode hex="${unicode}"/>
<outline><contour>${points.join('')}</contour></outline></glyph>`,
})
const point = (x: number, y: number, type?: string) =>
  `<point x="${x}" y="${y}"${type ? ` type="${type}"` : ''}/>`

// A: three handles in one segment and two in the closing one. B: handles only.
const ENTRIES: UfoWorkspaceEntry[] = [
  {
    relativePath: `${NAME}/metainfo.plist`,
    text: plist(
      '<dict><key>creator</key><string>test</string><key>formatVersion</key><integer>3</integer></dict>'
    ),
  },
  {
    relativePath: `${NAME}/fontinfo.plist`,
    text: plist(
      '<dict><key>familyName</key><string>Implied</string><key>styleName</key><string>Regular</string><key>unitsPerEm</key><integer>1000</integer></dict>'
    ),
  },
  {
    relativePath: `${NAME}/layercontents.plist`,
    text: plist(
      '<array><array><string>public.default</string><string>glyphs</string></array></array>'
    ),
  },
  {
    relativePath: `${NAME}/glyphs/contents.plist`,
    text: plist(
      '<dict><key>A</key><string>A_.glif</string><key>B</key><string>B_.glif</string></dict>'
    ),
  },
  glif('A', '0041', [
    point(0, 0, 'qcurve'),
    point(0, 200),
    point(200, 400),
    point(400, 200),
    point(400, 0, 'qcurve'),
    point(400, -100),
    point(0, -100),
  ]),
  glif('B', '0042', [
    point(0, 0),
    point(400, 0),
    point(400, 400),
    point(0, 400),
  ]),
]

const imported = await importUfoWorkspaceEntries(ENTRIES, {
  title: 'Implied',
  sourceFolderName: NAME,
})
const { fontData } = imported
const pathOf = (id: string): PathData =>
  Object.values(
    fontData.glyphs[id]!.layers as Record<string, GlyphLayerData>
  )[0]!.paths[0]!

// The points that the outline passes, worked out by hand.
const PASSED = {
  A: [
    [0, 0],
    [100, 300],
    [300, 300],
    [400, 0],
    [200, -100],
  ],
  B: [
    [200, 0],
    [400, 200],
    [200, 400],
    [0, 200],
  ],
}

// The points that are passed make a polygon, and each curve adds two thirds of
// the triangle that its handle makes with its ends.
const AREA = {
  A: 110000 + ((10000 + 10000 + 10000 + 10000 + 10000) * 2) / 3,
  B: 80000 + (4 * 20000 * 2) / 3,
}

const byPlace = (points: number[][]) =>
  points
    .map(([x, y]) => [x! + 0, y! + 0])
    .sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!)

getPaper().setup(new (getPaper().Size)(1, 1))

describe.each(['A', 'B'] as const)('implied points of %s', (id) => {
  it.each(['ttf', 'otf'] as const)('are kept in a %s font', async (format) => {
    const blob = await exportGlyphListAsBinary({
      fontData,
      glyphs: Object.values(fontData.glyphs),
      format,
    })
    const font = opentype.parse(await blob.arrayBuffer())
    const { commands } = font.charToGlyph(id).path
    const kind = format === 'ttf' ? 'Q' : 'C'
    const passed = commands.flatMap((command) =>
      command.type === kind ? [[command.x, command.y]] : []
    )
    expect(byPlace(passed)).toEqual(byPlace(PASSED[id]))
  })

  it('are drawn, copied and measured', () => {
    const path = pathOf(id)
    const curves = PASSED[id].length
    const svg = packPaths([path]).toSVGPath()
    expect(svg.match(/Q/g)).toHaveLength(curves)
    expect(svg).not.toContain('C')
    const copied = serializeClipboardPathsAsSvg({
      type: 'kumiko-paths',
      paths: [path],
    })!
    const d = copied.match(/ d="([^"]*)"/)![1]!
    expect(d.match(/Q/g)).toHaveLength(curves)
    expect(d).not.toContain('C')

    const measured = computeInkArea([flattenContour(path.nodes)])
    const joined = Math.abs(pathToPaperPath(getPaper(), path)!.area)
    expect(Math.abs(measured / AREA[id] - 1)).toBeLessThan(0.01)
    expect(joined).toBeCloseTo(AREA[id], 0)
  })

  it('move with an offset that keeps the points of the file', () => {
    const path = pathOf(id)
    const [moved] = offsetGlyphPaths([path], 10).paths
    expect(moved!.nodes.map(({ id: nodeId }) => nodeId)).toEqual(
      path.nodes.map(({ id: nodeId }) => nodeId)
    )
    const change = measureChange(
      addImpliedPoints(path),
      addImpliedPoints(moved!)
    )
    expect(change).toBeGreaterThan(9)
    expect(change).toBeLessThan(15)
  })
})
