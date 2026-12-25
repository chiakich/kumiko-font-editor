import { useSyncExternalStore } from 'react'

// Something this browser remembers, off until it is set.
export const createStoredFlag = (storageKey: string) => {
  const read = () => {
    try {
      const stored = globalThis.localStorage?.getItem(storageKey)
      return stored ? stored === 'true' : null
    } catch {
      return null
    }
  }

  let current: boolean | null | undefined
  const listeners = new Set<() => void>()
  // Null until it is set.
  const getChoice = () => (current === undefined ? (current = read()) : current)
  const get = () => getChoice() ?? false
  const set = (value: boolean) => {
    if (value === getChoice()) return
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
  const useChoice = () => useSyncExternalStore(subscribe, getChoice)
  return { get, getChoice, set, useFlag, useChoice }
}
