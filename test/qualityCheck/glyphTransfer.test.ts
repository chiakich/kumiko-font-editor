import { describe, expect, it } from 'vitest'
import type { PathData, PathNode } from '@/domain'
import { flattenResolvedGlyph } from '@/lib/qualityCheck/glyphInk'
import { applyGlyphTransfer, packGlyph } from '@/lib/qualityCheck/glyphTransfer'
import {
  resolveFontGlyphs,
  type ResolvedGlyph,
} from '@/lib/qualityCheck/resolvedGlyph'

const on = (x: number, y: number, segmentType?: 'quadratic'): PathNode => ({
  id: `${x},${y}`,
  kind: 'oncurve',
  x,
  y,
  ...(segmentType && { segmentType }),
})
const off = (x: number, y: number): PathNode => ({
  id: `${x},${y}`,
  kind: 'offcurve',
  x,
  y,
})
const contour = (nodes: PathNode[], closed = true): PathData => ({
  id: 'p',
  nodes,
  closed,
})
const glyph = (id: string, paths: PathData[]): ResolvedGlyph => ({
  id,
  name: id,
  unicode: null,
  unicodes: [],
  advance: 1000,
  paths,
  componentRefs: [],
})
const hold = (glyphs: ResolvedGlyph[]) => {
  const held: Record<string, ResolvedGlyph> = {}
  applyGlyphTransfer(held, { glyphs: glyphs.map(packGlyph), removedIds: [] })
  return held
}

describe('glyph transfer', () => {
  it('draws the same after packing', () => {
    const cubic = contour([on(0, 0), off(0, 50), off(50, 100), on(100, 100)])
    const quadratic = contour([
      off(0, 50),
      off(50, 100),
      on(100, 100, 'quadratic'),
      on(0, 0),
    ])
    const onlyHandles = contour([off(0, 0), off(9, 0), off(9, 9), off(0, 9)])
    const open = contour([on(0, 0), on(500, 0), on(500, 500)], false)
    const glyphs = [
      glyph('mixed', [cubic, contour([]), open, quadratic]),
      glyph('handles', [onlyHandles]),
      glyph('fractions', [contour([on(0.1, 1 / 3), on(700.7, 0), on(3, 9.9)])]),
      glyph('empty', []),
    ]
    const held = hold(glyphs)
    for (const original of glyphs) {
      expect(flattenResolvedGlyph(held[original.id]!, held)).toEqual(
        flattenResolvedGlyph(original, {})
      )
    }
    expect(held.mixed!.paths.map(({ closed }) => closed)).toEqual([
      true,
      true,
      false,
      true,
    ])
  })

  it('keeps coordinates as small as they can be without a loss', () => {
    const outlineOf = (x: number) =>
      packGlyph(glyph('a', [contour([on(x, 0)])])).outline
    expect(outlineOf(12.5)).toBeInstanceOf(Float32Array)
    expect(outlineOf(12.1)).toBeInstanceOf(Float64Array)
  })

  it('lets go of removed glyphs', () => {
    const held = hold([glyph('a', []), glyph('b', [])])
    applyGlyphTransfer(held, { glyphs: [], removedIds: ['a'] })
    expect(Object.keys(held)).toEqual(['b'])
  })

  it('reuses the snapshot of a glyph that did not change', () => {
    const layered = {
      id: 'a',
      name: 'a',
      activeLayerId: 'm',
      layers: {
        m: {
          id: 'm',
          name: 'm',
          paths: [],
          componentRefs: [],
          anchors: [],
          guidelines: [],
          metrics: { width: 500, lsb: 0, rsb: 0 },
        },
      },
    } as never
    const first = resolveFontGlyphs({ glyphs: { a: layered } })
    const second = resolveFontGlyphs({ glyphs: { a: layered } })
    expect(second.glyphs.a).toBe(first.glyphs.a)
  })
})
