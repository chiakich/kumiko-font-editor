import { beforeEach, expect, it, vi } from 'vitest'
import type { FontData } from '@/domain'
import { getShapingPreviewFontBuffer } from '@/features/common/openTypeFeatures/utils/shapingPreviewFont'
import { compileManagedFontFeatures } from '@/lib/openTypeFeatures/compileManagedFontFeatures'
import { buildSfntInWorker } from '@/lib/fontFormats/previewSfntWorkerClient'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))
vi.mock('@/lib/fontFormats/previewSfntWorkerClient', () => ({
  buildSfntInWorker: vi.fn(async () => new ArrayBuffer(8)),
}))
vi.mock('@/lib/openTypeFeatures/compileManagedFontFeatures', () => ({
  compileManagedFontFeatures: vi.fn(async (buffer: ArrayBuffer) => buffer),
}))

const compile = vi.mocked(compileManagedFontFeatures)
const buildOutlines = vi.mocked(buildSfntInWorker)
const makeFont = (glyphs: FontData['glyphs'] = {}): FontData => ({
  glyphs,
  glyphOrder: [],
})

beforeEach(() => vi.clearAllMocks())

it('draws the outlines once while rules and kerning change', async () => {
  const glyphs = {}
  await getShapingPreviewFontBuffer(makeFont(glyphs), undefined, null)
  await getShapingPreviewFontBuffer(makeFont(glyphs), undefined, null)
  expect(buildOutlines).toHaveBeenCalledTimes(1)
  expect(compile).toHaveBeenCalledTimes(2)
  await getShapingPreviewFontBuffer(makeFont({}), undefined, null)
  expect(buildOutlines).toHaveBeenCalledTimes(2)
})

it('keeps only the two latest compiled fonts', async () => {
  const fonts = [makeFont(), makeFont(), makeFont()]
  for (const font of fonts) {
    await getShapingPreviewFontBuffer(font, undefined, null)
  }
  await getShapingPreviewFontBuffer(fonts[1]!, undefined, null)
  await getShapingPreviewFontBuffer(fonts[2]!, undefined, null)
  expect(compile).toHaveBeenCalledTimes(3)
  await getShapingPreviewFontBuffer(fonts[0]!, undefined, null)
  expect(compile).toHaveBeenCalledTimes(4)
})

it('builds again after a failure', async () => {
  const font = makeFont()
  buildOutlines.mockRejectedValueOnce(new Error('stopped'))
  await expect(
    getShapingPreviewFontBuffer(font, undefined, null)
  ).rejects.toThrow()
  await expect(
    getShapingPreviewFontBuffer(font, undefined, null)
  ).resolves.toBeTruthy()
})
