import opentype from 'opentype.js'
import { expect, it, vi } from 'vitest'
import { parseOpenType } from '@/lib/fontFormats/parseOpenType'

const makeFont = () => {
  const options = { advanceWidth: 1000, path: new opentype.Path() }
  return new opentype.Font({
    familyName: 'Test',
    styleName: 'Regular',
    unitsPerEm: 1000,
    ascender: 880,
    descender: -120,
    glyphs: [
      new opentype.Glyph({ name: '.notdef', unicode: 0, ...options }),
      new opentype.Glyph({ name: 'uni6E56', unicode: 0x6e56, ...options }),
    ],
  }).toArrayBuffer()
}

// Its cmap is moved to the end, where one for Mac Roman follows the first.
const withMacRoman = (buffer: ArrayBuffer) => {
  const view = new DataView(buffer)
  const record = Array.from(
    { length: view.getUint16(4) },
    (_, index) => 12 + index * 16
  ).find((at) => view.getUint32(at) === 0x636d6170)!
  const old = view.getUint32(record + 8)
  const unicode = new Uint8Array(buffer, old + view.getUint32(old + 8))
  const start = Math.ceil(buffer.byteLength / 4) * 4
  const roman = 20 + unicode.length
  const result = new Uint8Array(start + roman + 262)
  result.set(new Uint8Array(buffer))
  result.set(unicode, start + 20)
  const out = new DataView(result.buffer)
  out.setUint32(record + 8, start)
  out.setUint32(record + 12, roman + 262)
  ;[0, 2, 0, 4, 0, 20, 1, 0].forEach((value, index) =>
    out.setUint16(start + index * 2, value)
  )
  out.setUint32(start + 16, roman)
  out.setUint16(start + roman + 2, 262)
  return result.buffer
}

it('reads the characters of a font that lists those of Mac Roman last', () => {
  const buffer = withMacRoman(makeFont())
  expect(() => opentype.parse(buffer)).toThrow()
  expect(parseOpenType(buffer).charToGlyphIndex('湖')).toBe(1)
})

it('leaves other fonts and broken files to the parser', () => {
  expect(parseOpenType(makeFont()).charToGlyphIndex('湖')).toBe(1)
  expect(() => parseOpenType(new ArrayBuffer(3))).toThrow()
})

it('reads such a font as the reference of the quality check too', async () => {
  const postMessage = vi.fn()
  const worker = { postMessage } as unknown as typeof globalThis.self
  vi.stubGlobal('self', worker)
  vi.stubGlobal('fetch', async () => new Response(''))
  await import('@/workers/referenceResidualWorker')
  const answerTo = async (fontBytes: ArrayBuffer) => {
    const payload = { requestId: 1, fontName: 'Test', fontBytes }
    const data = { type: 'build-reference-residual', payload }
    await worker.onmessage!(new MessageEvent('message', { data }))
    return postMessage.mock.lastCall![0] as unknown
  }
  // Too few characters to learn from, which is found out after reading them.
  const answers = [
    await answerTo(makeFont()),
    await answerTo(withMacRoman(makeFont())),
  ]
  vi.unstubAllGlobals()
  expect(answers[1]).toEqual(answers[0])
})
