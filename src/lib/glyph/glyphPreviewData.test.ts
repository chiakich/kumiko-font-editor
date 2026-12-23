import { expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { buildPathSvg } from '@/lib/glyph/glyphPreviewData'

it('draws a closing curve in the way of the node that it ends on', () => {
  const nodes: PathData['nodes'] = [
    { id: 'a', kind: 'oncurve', segmentType: 'quadratic', x: 0, y: 0 },
    { id: 'b', kind: 'oncurve', segmentType: 'line', x: 100, y: 0 },
    { id: 'c', kind: 'offcurve', x: 100, y: 50 },
    { id: 'd', kind: 'offcurve', x: 50, y: 100 },
  ]
  const svg = buildPathSvg({ paths: [{ id: 'p', closed: true, nodes }] })
  expect(svg).toContain('Q')
  expect(svg).not.toContain('C')
})
