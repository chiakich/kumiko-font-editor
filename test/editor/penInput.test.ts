import { afterEach, expect, it, vi } from 'vitest'
import { toaster } from '@/components/ui/toaster'
import {
  drawWithFingers,
  notePen,
  tellOfHeldFinger,
  usePenInput,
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
