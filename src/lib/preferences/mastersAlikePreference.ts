import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'kumiko.app.keepsMastersAlike.v1'

const read = () => {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) !== 'false'
  } catch {
    return true
  }
}

let current: boolean | null = null
const listeners = new Set<() => void>()

export const getKeepsMastersAlike = () => (current ??= read())

export const setKeepsMastersAlike = (value: boolean) => {
  current = value
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, String(value))
  } catch {
    // The setting still works until the page is closed.
  }
  listeners.forEach((listener) => listener())
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useKeepsMastersAlike = () =>
  useSyncExternalStore(subscribe, getKeepsMastersAlike)
