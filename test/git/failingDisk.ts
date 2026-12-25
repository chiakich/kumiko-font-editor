import { normalizeStorePath, type FileStore } from '@/lib/git/fileStore'
import { createMemoryFileStore } from './memoryFileStore'

export class DiskError extends Error {
  code: string

  constructor(code: string, path: string) {
    super(`${code}: ${path}`)
    this.name = 'DiskError'
    this.code = code
  }
}

const isWithin = (path: string, parent: string) =>
  parent === '' || path === parent || path.startsWith(`${parent}/`)

// A disk that fails on command, and that keeps what was on it when it does.
export const createFailingDisk = (
  inner: FileStore = createMemoryFileStore()
) => {
  let steps = 0
  let killed = false
  let ejected = false
  let kill: { at: number; tears: boolean } | null = null
  let free = Number.POSITIVE_INFINITY
  const locked = new Set<string>()
  const readOnly = new Set<string>()

  const check = (path: string) => {
    if (killed) throw new DiskError('EKILLED', path)
    if (ejected) throw new DiskError('EIO', path)
    if (locked.has(path)) throw new DiskError('EBUSY', path)
  }

  // `tear` is what a program that dies in the middle of this step leaves.
  const step = async <T>(
    path: string,
    run: () => Promise<T>,
    tear?: () => Promise<unknown>
  ): Promise<T> => {
    check(path)
    if ([...readOnly].some((parent) => isWithin(path, parent))) {
      throw new DiskError('EROFS', path)
    }
    steps += 1
    if (kill && steps === kill.at) {
      killed = true
      if (kill.tears) await tear?.()
      throw new DiskError('EKILLED', path)
    }
    return run()
  }

  const read = async <T>(path: string, run: () => Promise<T>) => {
    check(path)
    return run()
  }

  const store: FileStore = {
    readFile: (raw) => {
      const path = normalizeStorePath(raw)
      return read(path, () => inner.readFile(path))
    },
    listDir: (raw) => {
      const path = normalizeStorePath(raw)
      return read(path, () => inner.listDir(path))
    },
    statPath: (raw) => {
      const path = normalizeStorePath(raw)
      return read(path, () => inner.statPath(path))
    },
    writeFile: (raw, data) => {
      const path = normalizeStorePath(raw)
      return step(
        path,
        async () => {
          const before = (await inner.statPath(path))?.size ?? 0
          const room = free + before
          // Whoever writes in place has emptied the file by then.
          await inner.writeFile(path, data.slice(0, Math.max(0, room)))
          free = Math.max(0, room - data.byteLength)
          if (data.byteLength > room) throw new DiskError('ENOSPC', path)
        },
        () => inner.writeFile(path, data.slice(0, data.byteLength >> 1))
      )
    },
    deleteFile: (raw) => {
      const path = normalizeStorePath(raw)
      return step(path, async () => {
        free += (await inner.statPath(path))?.size ?? 0
        return inner.deleteFile(path)
      })
    },
    makeDir: (raw) => {
      const path = normalizeStorePath(raw)
      return step(path, () => inner.makeDir(path))
    },
    removeDir: (raw, options) => {
      const path = normalizeStorePath(raw)
      return step(path, () => inner.removeDir(path, options))
    },
  }

  return {
    store,
    // What was asked of the disk so far, other than reading.
    countSteps: () => steps,
    leaveFree: (bytes: number) => {
      free = bytes
    },
    lock: (path: string) => locked.add(normalizeStorePath(path)),
    unlock: (path: string) => locked.delete(normalizeStorePath(path)),
    makeReadOnly: (path = '') => readOnly.add(normalizeStorePath(path)),
    makeWritable: (path = '') => readOnly.delete(normalizeStorePath(path)),
    eject: () => {
      ejected = true
    },
    insert: () => {
      ejected = false
    },
    // At the n-th step from now. Nothing works after it until `restart`.
    killAtStep: (count: number, { tears = false } = {}) => {
      kill = { at: steps + count, tears }
    },
    wasKilled: () => killed,
    restart: () => {
      killed = false
      kill = null
    },
  }
}

export type FailingDisk = ReturnType<typeof createFailingDisk>

// Runs `work` on a new disk for each of its steps and stops it there.
export const killAtEveryStep = async (
  prepare: (disk: FailingDisk) => Promise<void>,
  work: (disk: FailingDisk) => Promise<unknown>,
  check: (disk: FailingDisk, step: number) => Promise<void>,
  options?: { tears?: boolean }
) => {
  for (let step = 1; ; step += 1) {
    const disk = createFailingDisk()
    await prepare(disk)
    disk.killAtStep(step, options)
    const error = await work(disk).then(
      () => null,
      (reason: unknown) => reason
    )
    if (!disk.wasKilled()) {
      if (error) throw error
      return step - 1
    }
    disk.restart()
    await check(disk, step)
  }
}
