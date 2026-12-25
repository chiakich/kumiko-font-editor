import { describe, expect, it } from 'vitest'
import {
  isEmptyGlyphToEdit,
  isKnownBlankGlyph,
} from '@/lib/glyph/glyphBlankness'
import type { GlyphData } from '@/domain'
import { normalizeGlyphToLayers } from '@/domain'

const makeGlyph = (input: {
  id: string
  unicode?: string | null
  drawn?: boolean
}): GlyphData =>
  normalizeGlyphToLayers({
    id: input.id,
    name: input.id,
    unicodes: input.unicode ? [input.unicode] : [],
    metrics: { width: 1000, lsb: 0, rsb: 0 },
    paths: input.drawn ? [{ id: 'p1', nodes: [], closed: true }] : [],
    components: [],
    componentRefs: [],
  }) as unknown as GlyphData

describe('glyph blankness', () => {
  it('recognizes known blank glyph names and unicodes', () => {
    expect(isKnownBlankGlyph(makeGlyph({ id: 'space' }))).toBe(true)
    expect(isKnownBlankGlyph(makeGlyph({ id: 'zerowidthjoiner' }))).toBe(true)
    expect(isKnownBlankGlyph(makeGlyph({ id: 'zerowidthspace' }))).toBe(true)
    expect(isKnownBlankGlyph(makeGlyph({ id: 'hairspace' }))).toBe(true)
    expect(isKnownBlankGlyph(makeGlyph({ id: 'thinspace' }))).toBe(true)
    expect(isKnownBlankGlyph(makeGlyph({ id: 'punctuationspace' }))).toBe(true)
    expect(isKnownBlankGlyph(makeGlyph({ id: 'figurespace' }))).toBe(true)
    expect(isKnownBlankGlyph(makeGlyph({ id: 'enspace' }))).toBe(true)
    expect(isKnownBlankGlyph(makeGlyph({ id: 'DEL' }))).toBe(true)
    expect(isKnownBlankGlyph(makeGlyph({ id: 'CR' }))).toBe(true)
    expect(isKnownBlankGlyph(makeGlyph({ id: 'cid1', unicode: '3000' }))).toBe(
      true
    )
    expect(isKnownBlankGlyph(makeGlyph({ id: 'cid1', unicode: '200D' }))).toBe(
      true
    )
    expect(isKnownBlankGlyph(makeGlyph({ id: 'cid1', unicode: '200B' }))).toBe(
      true
    )
    expect(isKnownBlankGlyph(makeGlyph({ id: 'cid1', unicode: '200A' }))).toBe(
      true
    )
    expect(isKnownBlankGlyph(makeGlyph({ id: 'cid1', unicode: '2009' }))).toBe(
      true
    )
    expect(isKnownBlankGlyph(makeGlyph({ id: 'cid1', unicode: '2008' }))).toBe(
      true
    )
    expect(isKnownBlankGlyph(makeGlyph({ id: 'cid1', unicode: '2007' }))).toBe(
      true
    )
    expect(isKnownBlankGlyph(makeGlyph({ id: 'cid1', unicode: '2002' }))).toBe(
      true
    )
    expect(isKnownBlankGlyph(makeGlyph({ id: 'cid1', unicode: '007F' }))).toBe(
      true
    )
    expect(isKnownBlankGlyph(makeGlyph({ id: 'cid1', unicode: '000D' }))).toBe(
      true
    )
    expect(isKnownBlankGlyph(makeGlyph({ id: 'A', unicode: '0041' }))).toBe(
      false
    )
    expect(isKnownBlankGlyph(makeGlyph({ id: '.notdef' }))).toBe(false)
  })

  it.each([
    ...'2000 2001 2003 2006 200C 200E 200F 202F 205F 2060 FE0F FEFF'
      .split(' ')
      .map((unicode) => ({ id: 'cid1', unicode })),
    { id: 'uni2002.vert' },
    { id: 'empty.circled' },
  ])('knows that nothing is drawn for $id $unicode', (input) => {
    expect(isEmptyGlyphToEdit(makeGlyph(input))).toBe(false)
  })

  it.each([
    // The Arabic number sign and the ogham dash next to a space of its kind.
    { id: 'cid1', unicode: '0600' },
    { id: 'cid1', unicode: '1681' },
    { id: 'cid1', unicode: '1680' },
    { id: 'uni00AD' },
    ...['uni3000', 'cr', 'empty'].map((id) => ({ id, unicode: '6E56' })),
    { id: 'uni6E56.vert' },
    { id: 'emptyset', unicode: '2205' },
  ])('still asks for $id $unicode', (input) => {
    expect(isEmptyGlyphToEdit(makeGlyph(input))).toBe(true)
  })

  it('excludes known blank glyphs from editable empty glyphs', () => {
    expect(isEmptyGlyphToEdit(makeGlyph({ id: 'space' }))).toBe(false)
    expect(isEmptyGlyphToEdit(makeGlyph({ id: '.notdef' }))).toBe(false)
    expect(isEmptyGlyphToEdit(makeGlyph({ id: 'A', drawn: false }))).toBe(true)
    expect(isEmptyGlyphToEdit(makeGlyph({ id: 'A', drawn: true }))).toBe(false)
  })

  it('ignores backups of a glyph that was cleared', () => {
    const glyph = makeGlyph({ id: 'A', drawn: false })
    const [layer] = Object.values(glyph.layers!)
    const paths = [{ id: 'p1', nodes: [], closed: true }]
    glyph.layers!.other = { ...layer!, id: 'other', type: 'backup', paths }
    expect(isEmptyGlyphToEdit(glyph)).toBe(true)
    glyph.layers!.other = { ...layer!, id: 'other', type: 'master', paths }
    expect(isEmptyGlyphToEdit(glyph)).toBe(false)
  })

  it('uses metadata drawable state for unloaded glyphs', () => {
    expect(
      isEmptyGlyphToEdit({
        id: 'A',
        name: 'A',
        unicodes: ['0041'],
        layerOrder: ['public.default'],
        hasDrawableContent: true,
      })
    ).toBe(false)
    expect(
      isEmptyGlyphToEdit({
        id: 'B',
        name: 'B',
        unicodes: ['0042'],
        layerOrder: ['public.default'],
        hasDrawableContent: false,
      })
    ).toBe(true)
    expect(
      isEmptyGlyphToEdit({
        id: 'C',
        name: 'C',
        unicodes: ['0043'],
        layerOrder: ['public.default'],
      })
    ).toBe(false)
  })
})
