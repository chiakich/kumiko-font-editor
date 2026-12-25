import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  DATABASE_UPGRADES,
  DB_VERSION,
  type DatabaseUpgrades,
} from '@/lib/project/databaseUpgrades'

const NAME = 'kumiko-font-editor'
type Rows = Record<string, unknown[]>

// As the site has it since version 10. Do not change this for a newer version.
const DATA: Rows = {
  kumiko_projects: [
    { projectId: 'p', title: 'Mine', glyphOrder: ['A', 'B'], exportDirty: 1 },
    { projectId: 'q', title: 'Other', glyphOrder: [], exportDirty: 0 },
  ],
  kumiko_glyphs: ['A', 'B'].map((glyphId, index) => ({
    projectId: 'p',
    glyphId,
    displayName: `name ${glyphId}`,
    exportDirty: 1,
    syncDirty: index,
    unicodeKeys: [`p\x00004${index + 1}`],
    componentRefKeys: glyphId === 'B' ? ['p\0A'] : [],
    layers: { Light: { paths: [{ id: 'x', nodes: [1, 2, 3] }] } },
  })),
  kumiko_ui_state: [{ projectId: 'p', key: 'x', value: { selected: 'A' } }],
}
const createVersion10 = (database: IDBDatabase) => {
  database.createObjectStore('kumiko_projects', { keyPath: 'projectId' })
  database.createObjectStore('kumiko_ui_state', {
    keyPath: ['projectId', 'key'],
  })
  const glyphs = database.createObjectStore('kumiko_glyphs', {
    keyPath: ['projectId', 'glyphId'],
  })
  glyphs.createIndex('byProject', 'projectId')
  glyphs.createIndex('byProjectExportDirty', ['projectId', 'exportDirty'])
  glyphs.createIndex('byProjectSyncDirty', ['projectId', 'syncDirty'])
  glyphs.createIndex('byUnicodeKey', 'unicodeKeys', { multiEntry: true })
  glyphs.createIndex('byDisplayName', ['projectId', 'displayName'])
  glyphs.createIndex('byComponentRefKey', 'componentRefKeys', {
    multiEntry: true,
  })
}

const settle = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
const openRaw = (version?: number, upgrade?: (db: IDBDatabase) => void) => {
  const request = indexedDB.open(NAME, version)
  request.onupgradeneeded = () => upgrade?.(request.result)
  return settle(request)
}
const store = async (
  version: number,
  data: Rows,
  create: (database: IDBDatabase) => void
) => {
  const database = await openRaw(version, create)
  const transaction = database.transaction(Object.keys(data), 'readwrite')
  for (const [name, rows] of Object.entries(data)) {
    rows.forEach((row) => transaction.objectStore(name).put(row))
  }
  await new Promise<void>((done) => (transaction.oncomplete = () => done()))
  database.close()
}
const readAll = async (database: IDBDatabase) => {
  const names = [...database.objectStoreNames]
  const transaction = database.transaction(names)
  const rows = await Promise.all(
    names.map((name) => settle(transaction.objectStore(name).getAll()))
  )
  return Object.fromEntries(names.map((name, index) => [name, rows[index]]))
}
const readClosed = async () => {
  const database = await openRaw()
  const rows = await readAll(database)
  const { version } = database
  database.close()
  return { version, rows }
}
const schemaOf = (database: IDBDatabase) => {
  const names = [...database.objectStoreNames]
  const transaction = database.transaction(names)
  return names.map((name) => {
    const { keyPath, indexNames } = transaction.objectStore(name)
    const indexes = [...indexNames].map((index) => {
      const item = transaction.objectStore(name).index(index)
      return [index, item.keyPath, item.multiEntry, item.unique]
    })
    return [name, keyPath, indexes]
  })
}

const loadPersistence = () => import('@/lib/project/persistence')
const opened: IDBDatabase[] = []
const connect = async (version?: number, upgrades?: DatabaseUpgrades) => {
  const { connectDatabase } = await loadPersistence()
  const database = await connectDatabase(version, upgrades)
  opened.push(database)
  return database
}
const NEXT = DB_VERSION + 1

beforeEach(() => {
  vi.resetModules()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  opened.splice(0).forEach((database) => database.close())
  const { openDatabase } = await loadPersistence()
  await openDatabase().then(
    (database) => database.close(),
    () => {}
  )
  await settle(indexedDB.deleteDatabase(NAME))
})

it('finds everything again after an upgrade', async () => {
  await store(10, DATA, createVersion10)
  const database = await connect(NEXT, {
    ...DATABASE_UPGRADES,
    [NEXT]: (db, transaction) => {
      db.createObjectStore('added', { keyPath: 'id' }).put({ id: 1 })
      transaction.objectStore('kumiko_projects').createIndex('t', 'title')
    },
  })
  const rows = await readAll(database)
  expect(rows).toEqual({ ...DATA, added: [{ id: 1 }] })
  const glyphs = database
    .transaction('kumiko_glyphs')
    .objectStore('kumiko_glyphs')
  expect(await settle(glyphs.index('byComponentRefKey').count('p\0A'))).toBe(1)
})

it('runs the steps in between in their order', async () => {
  await store(10, DATA, createVersion10)
  const order: number[] = []
  const steps = [11, 12, 13, 14].map((version) => [
    version,
    () => order.push(version),
  ])
  await connect(14, { ...DATABASE_UPGRADES, ...Object.fromEntries(steps) })
  expect(order).toEqual([11, 12, 13, 14])
})

it('has a step for each version, with the same stores for old and new', async () => {
  for (let version = 10; version <= DB_VERSION; version += 1) {
    expect(DATABASE_UPGRADES[version]).toBeTypeOf('function')
  }
  const fresh = await connect()
  const schema = schemaOf(fresh)
  fresh.close()
  await settle(indexedDB.deleteDatabase(NAME))
  await store(10, DATA, createVersion10)
  const old = await connect()
  expect(schemaOf(old)).toEqual(schema)
  expect(await readAll(old)).toMatchObject(DATA)
})

it('leaves the data alone when nobody wrote a step', async () => {
  await store(10, DATA, createVersion10)
  const { openDatabase } = await loadPersistence()
  const open = indexedDB.open.bind(indexedDB)
  const spy = vi
    .spyOn(indexedDB, 'open')
    .mockImplementation((name) => open(name, NEXT))
  await openDatabase().then(
    (database) => database.close(),
    () => {}
  )
  spy.mockRestore()
  expect(await readClosed()).toEqual({ version: 10, rows: DATA })
  expect(await readAll(await openDatabase())).toEqual(DATA)
})

it('leaves the data alone when a step fails halfway', async () => {
  await store(10, DATA, createVersion10)
  const { UPGRADE_FAILED_MESSAGE } = await loadPersistence()
  const upgrade = connect(NEXT, {
    ...DATABASE_UPGRADES,
    [NEXT]: (database) => {
      database.deleteObjectStore('kumiko_glyphs')
      throw new Error('broken')
    },
  })
  await expect(upgrade).rejects.toThrow(UPGRADE_FAILED_MESSAGE)
  expect(await readClosed()).toEqual({ version: 10, rows: DATA })
})

it('does not touch a database of a newer app', async () => {
  await store(NEXT, DATA, createVersion10)
  const { openDatabase, OUTDATED_MESSAGE } = await loadPersistence()
  await expect(openDatabase()).rejects.toThrow(OUTDATED_MESSAGE)
  expect(await readClosed()).toEqual({ version: NEXT, rows: DATA })
})

it('keeps the stores from before version 10', async () => {
  const former = { projects: [{ id: 'old', title: 'Old' }] }
  await store(9, { ...former, ...DATA }, (database) => {
    database.createObjectStore('projects', { keyPath: 'id' })
    createVersion10(database)
    database.deleteObjectStore('kumiko_ui_state')
    database.createObjectStore('kumiko_ui_state', {
      keyPath: ['projectId', 'key'],
    })
  })
  const { openDatabase } = await loadPersistence()
  expect(await readAll(await openDatabase())).toEqual({ ...former, ...DATA })
})

it('lets another tab upgrade after a last save', async () => {
  await store(10, DATA, createVersion10)
  const { listenToDatabase, openDatabase } = await loadPersistence()
  const save = async (title: string) => {
    const database = await openDatabase()
    const transaction = database.transaction('kumiko_projects', 'readwrite')
    transaction
      .objectStore('kumiko_projects')
      .put({ projectId: 'p', title, glyphOrder: [] })
    await new Promise<void>((done) => (transaction.oncomplete = () => done()))
  }
  await openDatabase()
  const stop = listenToDatabase({
    onBlocked: () => {},
    onReady: () => {},
    onOutdated: () => save('saved at the last moment'),
  })
  const upgraded = await openRaw(NEXT)
  opened.push(upgraded)
  stop()
  const [project] = (await readAll(upgraded)).kumiko_projects as {
    title: string
  }[]
  expect(project!.title).toBe('saved at the last moment')
  await expect(save('too late')).rejects.toThrow()
})

it('replaces a connection that was closed without a word', async () => {
  const { openDatabase } = await loadPersistence()
  const dead = await openDatabase()
  dead.close()
  const [first, second] = await Promise.all([openDatabase(), openDatabase()])
  expect(first).toBe(second)
  expect(Object.keys(await readAll(first))).toHaveLength(3)

  dead.onclose?.(new Event('close'))
  expect(await openDatabase()).toBe(first)
})

it('keeps the connection of a job until its end', async () => {
  const { withDatabaseHeld, openDatabase } = await loadPersistence()
  let finish = () => {}
  const job = withDatabaseHeld(async () => {
    const before = await openDatabase()
    await new Promise<void>((resolve) => (finish = resolve))
    return (await openDatabase()) === before
  })
  await openDatabase()
  let upgraded: IDBDatabase | undefined
  const upgrade = openRaw(NEXT).then((database) => {
    opened.push(database)
    upgraded = database
  })
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(upgraded).toBeUndefined()
  finish()
  expect(await job).toBe(true)
  await upgrade
})

it('tells every waiting tab that others are in the way', async () => {
  await store(10, DATA, createVersion10)
  const older = await openRaw(10)
  const { listenToDatabase } = await loadPersistence()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const events: string[] = []
  const stop = listenToDatabase({
    onBlocked: () => events.push('blocked'),
    onReady: () => events.push('ready'),
    onOutdated: () => {},
  })
  const upgrades = { ...DATABASE_UPGRADES, [NEXT]: () => {} }
  const tabs = [connect(NEXT, upgrades), connect(NEXT, upgrades)]
  await new Promise((resolve) => setImmediate(resolve))
  vi.runAllTimers()
  expect(events).toEqual(['blocked', 'blocked'])
  older.close()
  vi.useRealTimers()
  await Promise.all(tabs)
  stop()
  expect(events).toEqual(['blocked', 'blocked', 'ready', 'ready'])
})
