import { afterEach, expect, it, vi } from 'vitest'
import { exportGlyphListAsBinary } from '@/lib/fontFormats/fontBinaryFormat'

afterEach(() => vi.unstubAllGlobals())

it.each([
  ['offline', () => Promise.reject(new TypeError('Failed to fetch'))],
  ['missing', () => Promise.resolve(new Response('', { status: 404 }))],
  ['a web page', () => Promise.resolve(new Response('<!doctype html>'))],
])('fails when the WOFF2 converter is %s', async (_, load) => {
  vi.stubGlobal('fetch', load)
  await expect(
    exportGlyphListAsBinary({
      fontData: { unitsPerEm: 1000 },
      glyphs: [],
      format: 'woff2',
    })
  ).rejects.toThrow('WOFF2')
})
