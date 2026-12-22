import { unzipSync, strFromU8 } from 'fflate'
import { expect, it } from 'vitest'
import { zipTextFiles } from '@/lib/fontFormats/zipFiles'

it('compresses files as they arrive', async () => {
  const files = [
    { path: 'a.ufo/glyphs/一.glif', text: '<point/>'.repeat(500) },
    { path: 'a.ufo/空.fea', text: '' },
  ]
  const seen: string[] = []
  const blob = await zipTextFiles(
    (async function* () {
      yield* files
    })(),
    ({ path }) => seen.push(path)
  )
  expect(seen).toEqual(files.map(({ path }) => path))
  expect(blob.size).toBeLessThan(600)
  const read = unzipSync(new Uint8Array(await blob.arrayBuffer()))
  expect(
    Object.entries(read).map(([path, bytes]) => ({
      path,
      text: strFromU8(bytes),
    }))
  ).toEqual(files)
})

it('passes on what went wrong while reading', async () => {
  await expect(
    zipTextFiles(
      // eslint-disable-next-line require-yield
      (async function* () {
        throw new Error('no glyph')
      })()
    )
  ).rejects.toThrow('no glyph')
})

it('does not keep memory for each file', async () => {
  const text = Array.from(
    { length: 6000 },
    (_, index) => `<point x="${index * 7}"/>`
  ).join('')
  expect(text.length).toBeGreaterThan(0x10000)
  const before = process.memoryUsage().arrayBuffers
  let peak = 0
  await zipTextFiles(
    (async function* () {
      for (let index = 0; index < 300; index += 1) {
        yield { path: `${index}.glif`, text }
      }
    })(),
    () => {
      peak = Math.max(peak, process.memoryUsage().arrayBuffers - before)
    }
  )
  expect(peak / 0x100000).toBeLessThan(400)
})
