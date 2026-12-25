import { expect, it } from 'vitest'
import type { GlyphData, PathData } from '@/domain'
import { findLostStrokes } from '@/features/editor/strokes/useStrokeWorkspace'
import { drawStroke } from '@/lib/strokes/reshapeStroke'

const stroke = (id: string): PathData =>
  drawStroke(
    { id, closed: true, nodes: [] },
    {
      line: [
        { kind: 'oncurve', x: 100, y: 0 },
        { kind: 'oncurve', x: 100, y: 700 },
      ],
      weight: { x: 60, y: 60 },
      cut: 'square',
      startWeight: 100,
      endWeight: 100,
    },
    'cubic'
  )!
const glyph = (...paths: PathData[]) =>
  ({
    id: 'A',
    activeLayerId: 'm',
    layers: { m: { id: 'm', paths } },
  }) as unknown as GlyphData

it('tells a stroke that was merged from one that a part took the place of', () => {
  const [old, part] = [stroke('old'), { ...stroke('new'), stroke: undefined }]
  expect(findLostStrokes(glyph(old), glyph(part)).replaced).toEqual(['old'])
  expect(findLostStrokes(glyph(old), glyph(part), [old]).replaced).toEqual([])
})
