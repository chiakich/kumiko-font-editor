import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'kumiko.app.verticalProjects.v1'

const read = (): string[] => {
  try {
    const ids: unknown = JSON.parse(
      globalThis.localStorage?.getItem(STORAGE_KEY) ?? '[]'
    )
    return Array.isArray(ids)
      ? ids.filter((id): id is string => typeof id === 'string')
      : []
  } catch {
    return []
  }
}

let verticalIds: ReadonlySet<string> | null = null
const listeners = new Set<() => void>()

export const isSetInColumns = (projectId: string | null) =>
  (verticalIds ??= new Set(read())).has(projectId ?? '')

export const setSetInColumns = (projectId: string | null, isOn: boolean) => {
  if (isSetInColumns(projectId) === isOn) return
  // Another tab may have saved the direction of another project.
  const next = new Set(read())
  if (isOn) next.add(projectId ?? '')
  else next.delete(projectId ?? '')
  verticalIds = next
  try {
    globalThis.localStorage?.setItem(
      STORAGE_KEY,
      JSON.stringify([...next].filter(Boolean))
    )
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

export const useIsSetInColumns = (projectId: string | null) =>
  useSyncExternalStore(subscribe, () => isSetInColumns(projectId))
