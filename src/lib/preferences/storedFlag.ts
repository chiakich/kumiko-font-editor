import { useSyncExternalStore } from 'react'

// Something this browser remembers, off until it is set.
export const createStoredFlag = (storageKey: string) => {
  const read = () => {
    try {
      return globalThis.localStorage?.getItem(storageKey) === 'true'
    } catch {
      return false
    }
  }

  let current: boolean | null = null
  const listeners = new Set<() => void>()
  const get = () => (current ??= read())
  const set = (value: boolean) => {
    if (value === get()) return
    current = value
    try {
      globalThis.localStorage?.setItem(storageKey, String(value))
    } catch {
      // It still holds until the page is closed.
    }
    listeners.forEach((listener) => listener())
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
  const useFlag = () => useSyncExternalStore(subscribe, get)
  return { get, set, useFlag }
}
