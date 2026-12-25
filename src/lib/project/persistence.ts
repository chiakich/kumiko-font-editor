import {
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
// Long enough for a save that is under way to go on.
const LEAVE_WHEN_IDLE_MS = 1000

// Workers pass errors on as messages, so these are told apart by them.
export const OUTDATED_MESSAGE = 'The database is newer than this app.'
export const UPGRADE_FAILED_MESSAGE = 'The database could not be upgraded.'

export interface DatabaseListener {
  // Other tabs keep the database from being upgraded.
  onBlocked: () => void
  onReady: () => void
  // Another tab upgrades the database, and this one cannot use it afterwards.
  onOutdated: () => void
}

const listeners = new Set<DatabaseListener>()
export const listenToDatabase = (listener: DatabaseListener) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const notify = (event: keyof DatabaseListener) =>
  listeners.forEach((listener) => listener[event]())

export const connectDatabase = (
  version: number = DB_VERSION,
  upgrades: DatabaseUpgrades = DATABASE_UPGRADES
) =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = globalThis.indexedDB.open(DB_NAME, version)
    let isUpgrading = false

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
    request.onblocked = () => notify('onBlocked')
    request.onsuccess = () => {
      notify('onReady')
      resolve(request.result)
    }
    request.onerror = () => {
      notify('onReady')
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

let connection: Promise<IDBDatabase> | null = null
let postponeLeaving: (() => void) | null = null

const forgetConnection = () => {
  connection = null
  postponeLeaving = null
}

// One connection for all, as no new one opens while another tab waits to upgrade.
const connect = async () => {
  const database = await connectDatabase()
  let timer: ReturnType<typeof setTimeout> | undefined
  const leave = () => {
    database.close()
    forgetConnection()
  }
  database.onclose = forgetConnection
  database.onversionchange = ({ newVersion }) => {
    if (newVersion === null) {
      leave()
      return
    }
    if (postponeLeaving) return
    postponeLeaving = () => {
      clearTimeout(timer)
      timer = setTimeout(leave, LEAVE_WHEN_IDLE_MS)
    }
    postponeLeaving()
    notify('onOutdated')
  }
  return database
}

export const openDatabase = () => {
  postponeLeaving?.()
  connection ??= connect().catch((error: unknown) => {
    forgetConnection()
    throw error
  })
  return connection
}
