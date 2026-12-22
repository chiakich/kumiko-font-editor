import { beforeAll, expect, it } from 'vitest'
import { resolveKerningPair } from '@/lib/kerning/resolveKerning'
import { synthesizeKerningFea } from '@/lib/openTypeFeatures/synthesizeKerning'
import type { KerningGroup, KerningPair } from '@/domain'
import { loadShapingRuntime } from './helpers/shapingRuntime'

const NAMES = ['a', 'b', 'c', 'x', 'y', 'z']
const kerningGroups: KerningGroup[] = [
  { id: 'L', name: 'L', side: 'left', glyphs: ['a', 'b', 'c'] },
  { id: 'R', name: 'R', side: 'right', glyphs: ['x', 'y', 'z'] },
]
const select = (name: string) =>
  name.startsWith('@')
    ? { kind: 'class' as const, classId: name.slice(1) }
    : { kind: 'glyph' as const, glyph: name }
const pairs = (text: string): KerningPair[] =>
  text.split(', ').map((item) => {
    const [left, right, value] = item.split(' ')
    return { left: select(left), right: select(right), value: Number(value) }
  })

let run: Awaited<ReturnType<typeof loadShapingRuntime>>
beforeAll(async () => {
  run = await loadShapingRuntime(
    NAMES,
    Object.fromEntries(NAMES.map((name) => [name, name.charCodeAt(0)]))
  )
}, 180000)

it.each([
  'a x 0, @L @R -50',
  '@L @R -50, a @R -20',
  '@L @R -50, @L x -20',
  '@L x -20, @L @R -50',
  '@L x -20, a @R -30, @L @R -50',
  '@L @R -50, a x -5, @L x -20, a @R 0',
])('kerns in the font as in the editor: %s', async (text) => {
  const kerningPairs = pairs(text)
  const fea = synthesizeKerningFea({
    kerningGroups,
    kerningPairs,
    verticalKerningPairs: kerningPairs,
    availableGlyphIds: new Set(NAMES),
  })!.text
  const words = ['a', 'b', 'c'].flatMap((left) =>
    ['x', 'y', 'z'].map((right) => [left, right])
  )
  const shaped = await Promise.all(
    words.map(async (word) => (await run(fea, word.join('')))[0].xAdvance - 600)
  )
  expect(shaped).toEqual(
    words.map(
      ([left, right]) =>
        resolveKerningPair({ kerningGroups, kerningPairs }, left, right).value
    )
  )
})
