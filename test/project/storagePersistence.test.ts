import { beforeEach, expect, it, vi } from 'vitest'

const FIREFOX = 'Mozilla/5.0 (X11; rv:140.0) Gecko/20100101 Firefox/140.0'
const CHROME = 'Mozilla/5.0 AppleWebKit/537.36 Chrome/140.0 Safari/537.36'
const persist = vi.fn(async () => false)
let isKept = false

const visit = async (userAgent: string) => {
  vi.resetModules()
  vi.stubGlobal('navigator', {
    userAgent,
    storage: { persist, persisted: async () => isKept },
  })
  return (await import('@/lib/project/storagePersistence')).keepStorage
}

beforeEach(() => {
  persist.mockClear()
  isKept = false
  const stored = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  })
})

it('asks once per visit where the browser decides by itself', async () => {
  const keepStorage = await visit(CHROME)
  await keepStorage(false)
  await keepStorage(true)
  expect(persist).toHaveBeenCalledTimes(1)
  await (
    await visit(CHROME)
  )(false)
  expect(persist).toHaveBeenCalledTimes(2)
  isKept = true
  await (
    await visit(CHROME)
  )(true)
  expect(persist).toHaveBeenCalledTimes(2)
})

it('asks the user of Firefox once, and only when there is work to keep', async () => {
  const keepStorage = await visit(FIREFOX)
  await keepStorage(false)
  expect(persist).not.toHaveBeenCalled()
  await keepStorage(true)
  await (
    await visit(FIREFOX)
  )(true)
  expect(persist).toHaveBeenCalledTimes(1)
})

it('does nothing where storage cannot be kept', async () => {
  const keepStorage = await visit(CHROME)
  vi.stubGlobal('navigator', { userAgent: CHROME })
  await expect(keepStorage(true)).resolves.toBeUndefined()
  persist.mockRejectedValueOnce(new Error('no'))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await expect((await visit(CHROME))(true)).resolves.toBeUndefined()
})
