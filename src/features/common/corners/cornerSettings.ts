import { useSyncExternalStore } from 'react'

export interface CornerSettings {
  // What was used last, in the units of one master.
  radius: number | null
  masterKey: string | null
  // Null follows the font.
  roundsInner: boolean | null
}

const FRESH: CornerSettings = {
  radius: null,
  masterKey: null,
  roundsInner: null,
}

let projectId: string | null = null
let current = FRESH
const listeners = new Set<() => void>()

const read = (id: string | null) => (id === projectId ? current : FRESH)

export const changeCornerSettings = (
  id: string | null,
  change: Partial<CornerSettings>
) => {
  current = { ...read(id), ...change }
  projectId = id
  listeners.forEach((listener) => listener())
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useCornerSettings = (id: string | null) =>
  useSyncExternalStore(subscribe, () => read(id))
