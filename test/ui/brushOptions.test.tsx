// @vitest-environment happy-dom
import { act, cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

import type { FontData } from '@/domain'
import { BrushOptions } from '@/features/editor/canvas/workspace/components/BrushOptions'
import {
  getBrushWeight,
  getIsBrushFlat,
} from '@/features/editor/strokes/drawing'
import { useStrokeState } from '@/features/editor/strokes/strokeState'
import { isMacSafari } from '@/features/editor/tools/isMacSafari'
import { drawWithFingers, notePen } from '@/features/editor/tools/penInput'
import {
  getIsBrushEven,
  setIsBrushEven,
  setIsBrushFlat,
} from '@/lib/preferences/brushPreference'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const onChange = vi.fn()

beforeEach(() => {
  useStore.getState().loadProjectState('project-a', 'Project A', {
    unitsPerEm: 1000,
    glyphs: {
      A: {
        id: 'A',
        name: 'A',
        activeLayerId: 'L',
        layerOrder: ['L'],
        layers: { L: { id: 'L', name: 'L', paths: [], metrics: {} } },
      },
    },
  } as unknown as FontData)
  useStrokeState.setState({ fontWeights: { '': { x: 88, y: 31 } } })
  renderWithProviders(
    <BrushOptions
      glyphId="A"
      onChange={onChange}
      onUndo={() => {}}
      onRedo={() => {}}
    />
  )
})
afterEach(() => {
  cleanup()
  setIsBrushEven(false)
  setIsBrushFlat(false)
  drawWithFingers()
  useStrokeState.setState((state) => ({
    fontWeights: null,
    next: { ...state.next, weight: null },
  }))
  useStore.getState().closeProjectState()
})

it('speaks of pressure as soon as there is a pen', () => {
  const simulated = screen.getByRole('button', { name: '輕重' })
  expect(simulated.getAttribute('aria-pressed')).toBe('true')
  act(() => notePen(0))
  expect(screen.queryByRole('button', { name: '輕重' })).toBeNull()
  expect(
    screen.getByRole('button', { name: '筆壓' }).getAttribute('aria-pressed')
  ).toBe('true')
})

it.each([
  ['Version/18.0 Safari/605.1.15', 0, true],
  ['Version/18.0 Mobile/15E148 Safari/604.1', 5, false],
  ['Chrome/140.0.0.0 Safari/537.36', 0, false],
])(
  'names another browser only to Safari on a Mac: %s',
  (agent, touch, isNamed) => {
    vi.stubGlobal('navigator', {
      userAgent: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) ${agent}`,
      maxTouchPoints: touch,
    })
    expect(isMacSafari(navigator)).toBe(isNamed)
    vi.unstubAllGlobals()
  }
)

it('remembers the choices in this browser', async () => {
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: '均勻' }))
  await user.click(screen.getByRole('button', { name: '平切' }))
  expect(getIsBrushEven()).toBe(true)
  expect(getIsBrushFlat()).toBe(true)
  expect(localStorage.getItem('kumiko.app.brushIsEven.v1')).toBe('true')
})

it('starts with the weight of the font', async () => {
  const user = userEvent.setup()
  const upright = screen.getByLabelText('直畫粗細') as HTMLInputElement
  expect(upright.value).toBe('88')
  expect((screen.getByLabelText('橫畫粗細') as HTMLInputElement).value).toBe(
    '31'
  )
  await user.clear(upright)
  await user.type(upright, '95{Enter}')
  expect(getBrushWeight('A')).toEqual({ x: 95, y: 31 })
})

it('changes both weights with one slider and goes back in one click', async () => {
  const user = userEvent.setup()
  const slider = screen.getByLabelText('筆刷粗細')
  const usual = screen.getByRole('button', { name: '字型粗細' })
  expect(slider.getAttribute('aria-valuetext')).toBe('100%')
  expect(usual.getAttribute('aria-pressed')).toBe('true')
  onChange.mockClear()
  act(() => slider.focus())
  await user.keyboard('{ArrowRight}{ArrowRight}')
  expect(getBrushWeight('A')).toEqual({ x: 97, y: 34 })
  expect(slider.getAttribute('aria-valuetext')).toBe('110%')
  expect(usual.getAttribute('aria-pressed')).toBe('false')
  expect(onChange).toHaveBeenCalled()
  await user.click(usual)
  expect(getBrushWeight('A')).toEqual({ x: 88, y: 31 })
  // Then it follows the font again.
  act(() => useStrokeState.setState({ fontWeights: { '': { x: 120, y: 40 } } }))
  expect(getBrushWeight('A')).toEqual({ x: 120, y: 40 })
})

it('is moved by every key, also for a thin font', async () => {
  const user = userEvent.setup()
  act(() => useStrokeState.setState({ fontWeights: { '': { x: 15, y: 15 } } }))
  act(() => screen.getByLabelText('筆刷粗細').focus())
  let last = 15
  for (let key = 0; key < 3; key += 1) {
    await user.keyboard('{ArrowLeft}')
    expect(getBrushWeight('A').x).toBe(last - 1)
    last -= 1
  }
})
