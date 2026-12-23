import { expect, it } from 'vitest'
import { reverseNodes } from '@/domain/glyphGeometry'
import {
  curve,
  makePath,
  measureChange,
  off,
  on,
  quad,
} from '@/lib/curves/testOutlines'

const typesOf = (nodes: ReturnType<typeof reverseNodes>) =>
  nodes.flatMap((node) => (node.kind === 'oncurve' ? [node.segmentType] : []))

it('gives each point the kind of the segment that now ends at it', () => {
  const closed = makePath([
    quad(0, 0),
    on(100, 0),
    off(150, 50),
    off(150, 80),
    curve(100, 100),
    off(0, 100),
  ])
  const reversed = reverseNodes(closed.nodes, true)
  expect(typesOf(reversed)).toEqual(['quadratic', 'cubic', 'line'])
  expect(measureChange(closed, { ...closed, nodes: reversed })).toBeLessThan(
    0.01
  )
  expect(reverseNodes(reversed, true)).toEqual(closed.nodes)

  const open = [on(0, 0), off(50, 90), quad(100, 0), on(200, 0)]
  expect(typesOf(reverseNodes(open, false))).toEqual([
    'line',
    'line',
    'quadratic',
  ])
})
