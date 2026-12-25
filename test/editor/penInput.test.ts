// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { toaster } from '@/components/ui/toaster'
import {
  drawWithFingers,
  notePen,
  notePressure,
  tellOfHeldFinger,
  usePenInput,
  watchForPen,
} from '@/features/editor/tools/penInput'

afterEach(() => {
  drawWithFingers()
  vi.restoreAllMocks()
})

it('tells once why a finger does not draw, and again when the pen is gone', () => {
  const create = vi.spyOn(toaster, 'create').mockReturnValue('toast')
  const isVisible = vi.spyOn(toaster, 'isVisible').mockReturnValue(false)
  notePen(1000)
  tellOfHeldFinger(2000)
  expect(create).toHaveBeenCalledTimes(1)
  tellOfHeldFinger(9000)
  notePen(15_000)
  tellOfHeldFinger(34_000)
  expect(create).toHaveBeenCalledTimes(1)
  tellOfHeldFinger(36_000)
  expect(create).toHaveBeenCalledTimes(2)
  isVisible.mockReturnValue(true)
  tellOfHeldFinger(60_000)
  expect(create).toHaveBeenCalledTimes(2)
  const { action } = create.mock.lastCall![0]
  action!.onClick()
  expect(usePenInput.getState().hasPen).toBe(false)
})

it('takes a pen for one with pressure until it has drawn without', () => {
  const hasPressure = () => usePenInput.getState().hasPressure
  expect(hasPressure()).toBe(false)
  notePen(0)
  expect(hasPressure()).toBe(true)
  // A mouse drew in between.
  notePressure(false)
  expect(hasPressure()).toBe(false)
  notePen(1)
  expect(hasPressure()).toBe(true)
  notePressure(false, true)
  notePen(2)
  expect(hasPressure()).toBe(false)
  notePressure(true, true)
  notePressure(false)
  notePen(3)
  expect(hasPressure()).toBe(true)
})

const send = (type: string, pointerType: string, buttons = 0) =>
  window.dispatchEvent(new PointerEvent(type, { pointerType, buttons }))

it('follows the device that moves now', () => {
  const stop = watchForPen()
  const hasPressure = () => usePenInput.getState().hasPressure
  send('pointermove', 'pen')
  expect(hasPressure()).toBe(true)
  send('pointermove', 'mouse', 1)
  expect(hasPressure()).toBe(true)
  send('pointermove', 'mouse')
  expect(hasPressure()).toBe(false)
  send('pointermove', 'pen')
  expect(hasPressure()).toBe(true)
  stop()
})

it('does not trust a mouse that may be a pen in the air', () => {
  const stop = watchForPen()
  send('pointermove', 'mouse')
  send('pointerdown', 'pen', 1)
  send('pointermove', 'pen', 1)
  send('pointermove', 'mouse')
  expect(usePenInput.getState().hasPressure).toBe(true)
  stop()
})
