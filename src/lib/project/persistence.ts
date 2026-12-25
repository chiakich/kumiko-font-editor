import {
  KUMIKO_UI_STATE_STORE,
  DATABASE_UPGRADES,
  DatabaseUpgradeError,
  DB_VERSION,
  upgradeDatabase,
  type DatabaseUpgrades,
} from '@/lib/project/databaseUpgrades'

export {
  KUMIKO_GLYPHS_STORE,
  KUMIKO_PROJECTS_STORE,
  KUMIKO_UI_STATE_STORE,
} from '@/lib/project/databaseUpgrades'

const DB_NAME = 'kumiko-font-editor'
// Other tabs save first, which takes a moment.
const BLOCKED_AFTER_MS = 3000

// Workers pass errors on as messages, so these are told apart by them.
export const OUTDATED_MESSAGE = 'The database is newer than this app.'
export const UPGRADE_FAILED_MESSAGE = 'The database could not be upgraded.'

export interface DatabaseListener {
  // Other tabs keep the database from being upgraded.
  onBlocked: () => void
  onReady: () => void
  // Another tab waits to upgrade the database until this has settled, and this
  // tab cannot use it afterwards.
  onOutdated: () => void | Promise<void>
}

const listeners = new Set<DatabaseListener>()
export const listenToDatabase = (listener: DatabaseListener) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const notify = (event: 'onBlocked' | 'onReady') =>
  listeners.forEach((listener) => listener[event]())

export const connectDatabase = (
  version: number = DB_VERSION,
  upgrades: DatabaseUpgrades = DATABASE_UPGRADES
) =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = globalThis.indexedDB.open(DB_NAME, version)
    let isUpgrading = false
    // The browser reports it only to the first of the tabs that wait.
    const blockedTimer = setTimeout(() => notify('onBlocked'), BLOCKED_AFTER_MS)
    const settle = () => {
      clearTimeout(blockedTimer)
      notify('onReady')
    }

    request.onupgradeneeded = ({ oldVersion }) => {
      isUpgrading = true
      const transaction = request.transaction!
      try {
        upgradeDatabase(request.result, transaction, oldVersion, upgrades)
      } catch (error) {
        console.error(error)
        // Leaves the database as it was.
        transaction.abort()
      }
    }
    request.onsuccess = () => {
      settle()
      resolve(request.result)
    }
    request.onerror = () => {
      settle()
      const { error } = request
      if (error?.name === 'VersionError') {
        reject(new DatabaseUpgradeError(OUTDATED_MESSAGE, { cause: error }))
      } else if (isUpgrading) {
        reject(
          new DatabaseUpgradeError(UPGRADE_FAILED_MESSAGE, { cause: error })
        )
      } else {
        reject(error)
      }
    }
  })

interface Connection {
  database: Promise<IDBDatabase>
  // Set once another tab waits to upgrade.
  leave: (() => void) | null
}

// One connection for all, as no new one opens while another tab waits to upgrade.
let current: Connection | null = null
let holds = 0

const forget = (connection: Connection) => {
  if (current === connection) current = null
}

const watchConnection = (connection: Connection, database: IDBDatabase) => {
  const leave = () => {
    database.close()
    forget(connection)
  }
  database.onclose = () => forget(connection)
  database.onversionchange = ({ newVersion }) => {
    if (newVersion === null) {
      leave()
      return
    }
    if (connection.leave) return
    connection.leave = leave
    // No timer here: a hidden page can wait for minutes until one fires.
    const release = holdDatabase()
    void Promise.allSettled(
      [...listeners].map(async (listener) => listener.onOutdated())
    ).then(release)
  }
}

const connect = () => {
  const connection: Connection = {
    leave: null,
    database: connectDatabase().then(
      (database) => {
        watchConnection(connection, database)
        return database
      },
      (error: unknown) => {
        forget(connection)
        throw error
      }
    ),
  }
  return connection
}

const isAlive = (database: IDBDatabase) => {
  try {
    database.transaction(KUMIKO_UI_STATE_STORE)
    return true
  } catch {
    return false
  }
}

export const openDatabase = async () => {
  const connection = (current ??= connect())
  const database = await connection.database
  // The close event can come late or never.
  if (isAlive(database)) return database
  database.close()
  forget(connection)
  current ??= connect()
  return current.database
}

// Keeps the connection while another tab waits to upgrade, until released.
export const holdDatabase = () => {
  holds += 1
  openDatabase().catch(() => undefined)
  let isHeld = true
  return () => {
    if (!isHeld) return
    isHeld = false
    holds -= 1
    if (holds === 0) current?.leave?.()
  }
}

// For jobs that would be left half done if they lost the database in between.
export const withDatabaseHeld = async <T>(job: () => Promise<T>) => {
  const release = holdDatabase()
  try {
    return await job()
  } finally {
    release()
  }
}
