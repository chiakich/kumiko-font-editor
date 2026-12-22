import { describe, expect, it } from 'vitest'
import {
  applyGlyphTransfer,
  createGlyphTransfer,
} from '@/lib/qualityCheck/glyphTransfer'
import {
  resolveFontGlyphs,
  type ResolvedGlyph,
} from '@/lib/qualityCheck/resolvedGlyph'

const glyph = (id: string, advance = 1000): ResolvedGlyph => ({
  id,
  name: id,
  unicode: null,
  unicodes: [],
  advance,
  paths: [],
  componentRefs: [],
})
const byId = (glyphs: ResolvedGlyph[]) =>
  Object.fromEntries(glyphs.map((item) => [item.id, item]))

describe('glyph transfer', () => {
  it('copies everything once, then only what changed', () => {
    const transfer = createGlyphTransfer()
    const held: Record<string, ResolvedGlyph> = {}
    const sync = (glyphs: Record<string, ResolvedGlyph>) => {
      const chunks = []
      for (const chunk of transfer.takeChanges(glyphs)) {
        applyGlyphTransfer(held, chunk)
        chunks.push(chunk)
      }
      return chunks
    }

    const first = byId(
      Array.from({ length: 1201 }, (_, index) => glyph(`g${index}`))
    )
    expect(sync(first).map((chunk) => chunk.glyphs.length)).toEqual([
      500, 500, 201,
    ])
    expect(held).toEqual(first)
    expect(sync({ ...first })).toEqual([])

    const next: Record<string, ResolvedGlyph> = {
      ...first,
      g3: glyph('g3', 900),
    }
    delete next.g5
    const chunks = sync(next)
    expect(chunks.flatMap((chunk) => chunk.glyphs)).toEqual([next.g3])
    expect(chunks.flatMap((chunk) => chunk.removedIds)).toEqual(['g5'])
    expect(held).toEqual(next)
  })

  it('sends a glyph again when the worker never took it', () => {
    const transfer = createGlyphTransfer()
    const glyphs = byId([glyph('a')])
    expect(() => {
      for (const chunk of transfer.takeChanges(glyphs)) {
        throw new Error(`cannot copy ${chunk.glyphs.length}`)
      }
    }).toThrow('cannot copy 1')
    expect([...transfer.takeChanges(glyphs)]).toHaveLength(1)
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
