import { describe, expect, it } from 'vitest'
import type { GlyphData } from '@/domain'
import { drawStroke } from '@/lib/strokes/reshapeStroke'
import { readStroke, type Stroke } from '@/lib/strokes/stroke'
import {
  buildClipboardPayloadFromSelection,
  materializeClipboardPaths,
  parseClipboardPathsText,
  serializeClipboardPathsAsSvg,
  type ClipboardPathPayload,
} from '@/features/editor/canvas/utils/clipboardPaths'

describe('clipboard path SVG export', () => {
  it('serializes font-coordinate paths as upright SVG paths', () => {
    const payload: ClipboardPathPayload = {
      type: 'kumiko-paths',
      paths: [
        {
          closed: true,
          nodes: [
            { x: 0, y: 0, kind: 'oncurve', segmentType: 'line' },
            { x: 50, y: 100, kind: 'offcurve' },
            { x: 150, y: 100, kind: 'offcurve' },
            { x: 200, y: 0, kind: 'oncurve', segmentType: 'cubic' },
          ],
        },
      ],
    }

    const svg = serializeClipboardPathsAsSvg(payload)

    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(svg).toContain('viewBox="0 0 200 100"')
    expect(svg).toContain('M 0 100 C 50 0 150 0 200 100 Z')
    expect(parseClipboardPathsText(svg ?? '')?.paths[0]).toMatchObject({
      closed: true,
      nodes: [
        { x: 0, y: 0, kind: 'oncurve' },
        { x: 50, y: 100, kind: 'offcurve' },
        { x: 150, y: 100, kind: 'offcurve' },
        { x: 200, y: 0, kind: 'oncurve', segmentType: 'cubic' },
      ],
    })
  })

  it('returns null when there are no serializable paths', () => {
    expect(
      serializeClipboardPathsAsSvg({ type: 'kumiko-paths', paths: [] })
    ).toBeNull()
  })

  it('copies the centre line of a stroke along with its outline', () => {
    const stroke: Stroke = {
      line: [
        { x: 300, y: 400, kind: 'oncurve' },
        { x: 300, y: 200, kind: 'offcurve' },
        { x: 200, y: 60, kind: 'offcurve' },
        { x: 10, y: 30, kind: 'oncurve' },
      ],
      weight: { x: 60, y: 30 },
      cut: 'round',
      startWeight: 180,
      endWeight: 20,
    }
    const path = drawStroke(
      { id: 'p', closed: true, nodes: [] },
      { ...stroke, isClockwise: true },
      'cubic'
    )!
    const glyph = {
      id: 'A',
      name: 'A',
      activeLayerId: 'm',
      layers: { m: { id: 'm', paths: [path] } },
    } as unknown as GlyphData
    const svg = serializeClipboardPathsAsSvg(
      buildClipboardPayloadFromSelection(
        glyph,
        path.nodes.map((node) => `p:${node.id}`)
      )!
    )!
    const place = path.nodes.reduce(
      (least, { x, y }) => ({
        x: Math.min(least.x, x),
        y: Math.min(least.y, y),
      }),
      { x: Infinity, y: Infinity }
    )
    const paste = (text: string, kind?: 'quadratic') =>
      materializeClipboardPaths(parseClipboardPathsText(text)!, place, kind)[0]!
    expect(readStroke(paste(svg))).toEqual({ ...stroke, isClockwise: true })
    expect(paste(svg).nodes).toMatchObject(
      path.nodes.map(({ x, y, kind }) => ({ x, y, kind }))
    )
    expect(readStroke(paste(svg, 'quadratic'))).toMatchObject(stroke)

    const drawnOver = svg.replace(/ d="M (\d+)/, (_, x) => ` d="M ${+x + 9}`)
    expect(drawnOver).not.toBe(svg)
    expect(paste(drawnOver).stroke).toBeUndefined()
  })
})
