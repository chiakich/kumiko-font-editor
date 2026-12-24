// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

import type { FontData, PathData } from '@/domain'
import { CanvasContextMenu } from '@/features/editor/canvas/workspace/components/CanvasContextMenu'
import { setLockedPathIds } from '@/features/editor/locks/contourLocks'
import i18n from '@/i18n'
import { makePath, on } from '@/lib/curves/testOutlines'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const row = (id: string, y: number) =>
  makePath([on(0, y), on(900, y), on(900, y + 60), on(0, y + 60)], true, id)

const onClose = vi.fn()
const open = (paths: PathData[], locked: string[] = []) => {
  useStore.getState().loadProjectState('p', 'P', {
    glyphs: {
      g: {
        id: 'g',
        name: 'g',
        activeLayerId: 'm',
        layers: {
          m: {
            id: 'm',
            name: 'm',
            type: 'master',
            paths,
            componentRefs: [],
            anchors: [],
            guidelines: [],
            metrics: { width: 1000, lsb: 0, rsb: 0 },
          },
        },
      },
    },
  } as unknown as FontData)
  setLockedPathIds(useStore.getState().fontData!.glyphs.g!, new Set(locked))
  const nothing = vi.fn()
  renderWithProviders(
    <CanvasContextMenu
      activeEditorGlyphId="g"
      copySelection={nothing}
      convertLineSegmentToCurve={nothing}
      cutSelection={nothing}
      fontData={useStore.getState().fontData}
      lockItems={[]}
      shapeItems={[]}
      partItems={[]}
      pasteSelection={nothing}
      position={{ x: 0, y: 0 }}
      reconnectSelectedNodes={nothing}
      reversePaths={nothing}
      setStartPoint={nothing}
      selectedNodeIds={paths
        .filter(({ id }) => !locked.includes(id))
        .flatMap(({ id, nodes }) => nodes.map((node) => `${id}:${node.id}`))}
      selectedSegment={null}
      onAddComment={nothing}
      onClose={onClose}
      onRequestCanvasUpdate={nothing}
    />
  )
}
const find = (key: string) => screen.queryByText(i18n.t(key))

afterEach(() => {
  cleanup()
  onClose.mockClear()
})

it('evens the space between strokes and closes', () => {
  open([row('low', 0), row('middle', 100), row('high', 500)])
  expect(find('editor.spaceEvenlyX')).toBeNull()
  fireEvent.click(find('editor.spaceEvenlyY')!)
  const { paths } = useStore.getState().fontData!.glyphs.g!.layers!.m!
  expect(paths.map(({ nodes }) => nodes[0]!.y)).toEqual([0, 250, 500])
  expect(onClose).toHaveBeenCalledOnce()
})

it('does not offer it where nothing would move', () => {
  open([row('low', 0), row('middle', 250), row('high', 500)])
  expect(find('editor.spaceEvenlyY')).toBeNull()
  expect(find('editor.reconnectControlPoints')).toBeTruthy()
})

it('leaves a locked hole where it is', () => {
  const hole = makePath(
    [on(100, 120), on(100, 140), on(800, 140), on(800, 120)],
    true,
    'hole'
  )
  open([row('low', 0), row('middle', 100), hole, row('high', 500)], ['hole'])
  fireEvent.click(find('editor.spaceEvenlyY')!)
  const { paths } = useStore.getState().fontData!.glyphs.g!.layers!.m!
  expect(paths.map(({ nodes }) => nodes[0]!.y)).toEqual([0, 250, 120, 500])
})
