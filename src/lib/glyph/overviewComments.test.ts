import { expect, it } from 'vitest'
import type { GlyphData } from '@/domain'
import {
  flattenGlyphOverviewTree,
  getGlyphOverviewTree,
} from '@/lib/glyph/glyphOverview'

const glyph = (id: string, done?: boolean) =>
  ({
    id,
    name: id,
    unicodes: [],
    comments:
      done === undefined
        ? undefined
        : [{ id: 'c', text: '太細', x: 0, y: 0, masterId: 'm', done }],
  }) as unknown as GlyphData

const idsWithComments = (glyphs: GlyphData[]) =>
  // Filters that were saved before there were comments.
  flattenGlyphOverviewTree(getGlyphOverviewTree(glyphs, {}, []))
    .find(({ id }) => id === 'has-comments')
    ?.glyphs.map(({ id }) => id)

it('lists the glyphs with an open comment, and nothing when there are none', () => {
  expect(idsWithComments([glyph('A', false), glyph('B', true)])).toEqual(['A'])
  expect(idsWithComments([glyph('A'), glyph('B', true)])).toBeUndefined()
})
