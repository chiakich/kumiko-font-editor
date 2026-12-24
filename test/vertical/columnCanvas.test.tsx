// @vitest-environment happy-dom
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CanvasWorkspace } from '@/features/editor/canvas/CanvasWorkspace'
import { createEmptyOpenTypeFeaturesState } from '@/lib/openTypeFeatures'
import { setRawFeatureTextSource } from '@/lib/openTypeFeatures/featureSourceSections'
import { setSetInColumns } from '@/lib/preferences/writingDirection'
import { useStore } from '@/store'
import { renderWithProviders } from '../ui/renderWithProviders'
import { makeFont, makeGlyph } from './verticalTestFont'

const nothing = () => {}
vi.stubGlobal(
  'Path2D',
  class {
    constructor() {
      return new Proxy(this, { get: () => nothing })
    }
  }
)
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
  new Proxy({} as Record<PropertyKey, unknown>, {
    get: (target, key) =>
      key in target
        ? target[key]
        : key === 'measureText'
          ? () => ({ width: 1 })
          : nothing,
  }) as never
)

const store = () => useStore.getState()

beforeEach(async () => {
  setSetInColumns(null, true)
  useStore.setState({
    projectId: null,
    fontData: makeFont([
      makeGlyph('ri', [200, -80, 800, 780], { character: '日' }),
      makeGlyph('comma', [50, -100, 350, 200], { character: '、' }),
      makeGlyph('comma.vert', [600, 500, 950, 800]),
    ]),
    selectedNodeIds: [],
    selectedSegment: null,
  })
  store().setEditorTextState('日、日', ['ri', 'comma', 'ri'], 3, 0)
  store().setSelectedGlyphId('ri')
  renderWithProviders(<CanvasWorkspace />)
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
})
afterEach(() => setSetInColumns(null, false))

const send = (type: string, y: number) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true })
  for (const key of ['pageX', 'clientX', 'pageY', 'clientY']) {
    Object.defineProperty(event, key, { value: key.endsWith('Y') ? y : 0 })
  }
  act(() => {
    document.querySelector('canvas')!.dispatchEvent(event)
  })
}

it('opens the vertical form that is shown below', () => {
  for (let y = 0; y < 3000; y += 10) {
    send('click', y)
    if (store().editorActiveGlyphIndex === 1) break
  }
  expect(store().editorGlyphIds).toEqual(['ri', 'comma.vert', 'ri'])
  expect(store().editorText).toBe('日、日')
})

it('walks along the column with the arrow keys', () => {
  fireEvent.keyDown(document.body, { key: 't' })
  act(() => store().setEditorTextCursorIndex(1))
  const input = document.querySelector('textarea')!
  const press = (key: string, extra = {}) => {
    fireEvent.keyDown(input, { key, ...extra })
    return [store().editorTextCursorIndex, store().editorActiveGlyphIndex]
  }
  expect(press('ArrowDown')).toEqual([2, 1])
  expect(press('ArrowDown', { isComposing: true })).toEqual([2, 1])
  expect(press('ArrowDown')).toEqual([3, 2])
  expect(press('ArrowDown')).toEqual([3, 2])
  expect(press('ArrowUp')).toEqual([2, 1])
  fireEvent.click(screen.getByRole('button', { name: '橫排' }))
  expect(press('ArrowUp')).toEqual([2, 1])
})

it('tells of the vertical form of the glyph being edited', () => {
  expect(screen.queryByText('直排時會換成「comma.vert」')).toBeNull()
  act(() => store().setEditorActiveGlyphIndex(1))
  expect(screen.getByText('直排時會換成「comma.vert」')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '改直排的字形' }))
  expect(store().selectedGlyphId).toBe('comma.vert')
  expect(screen.queryByRole('button', { name: '改直排的字形' })).toBeNull()
})

it('says so where a vertical form cannot be told', () => {
  const note = '有些字的直排字形無法預覽，先顯示原字'
  const setRules = (body: string) =>
    act(() =>
      useStore.setState({
        fontData: {
          ...store().fontData!,
          openTypeFeatures: setRawFeatureTextSource(
            createEmptyOpenTypeFeaturesState(),
            `feature aalt { feature vert; } aalt; feature vert { ${body} } vert;`
          ),
        },
      })
    )
  setRules('sub comma by comma.vert;')
  expect(screen.queryByText(note)).toBeNull()
  setRules("sub ri comma' by comma.vert;")
  expect(screen.getByText(note)).toBeInTheDocument()
  act(() => setSetInColumns(null, false))
  expect(screen.queryByText(note)).toBeNull()
})
