export const KUMIKO_PROJECTS_STORE = 'kumiko_projects'
export const KUMIKO_GLYPHS_STORE = 'kumiko_glyphs'
export const KUMIKO_UI_STATE_STORE = 'kumiko_ui_state'

// See "Changing the database" in docs/kumiko-project-persistence.md.
export const DB_VERSION = 10
const FIRST_VERSION = 10

type UpgradeStep = (database: IDBDatabase, transaction: IDBTransaction) => void
export type DatabaseUpgrades = Readonly<Record<number, UpgradeStep>>

export class DatabaseUpgradeError extends Error {
  override name = 'DatabaseUpgradeError'
}

const GLYPH_INDEXES: [string, string | string[], IDBIndexParameters?][] = [
  ['byProject', 'projectId'],
  ['byProjectExportDirty', ['projectId', 'exportDirty']],
  ['byProjectSyncDirty', ['projectId', 'syncDirty']],
  ['byUnicodeKey', 'unicodeKeys', { multiEntry: true }],
  ['byDisplayName', ['projectId', 'displayName']],
  ['byComponentRefKey', 'componentRefKeys', { multiEntry: true }],
]

export const DATABASE_UPGRADES: DatabaseUpgrades = {
  // Stores of former versions stay as they were, though nothing reads them.
  10: (database, transaction) => {
    const ensureStore = (name: string, keyPath: string | string[]) =>
      database.objectStoreNames.contains(name)
        ? transaction.objectStore(name)
        : database.createObjectStore(name, { keyPath })
    ensureStore(KUMIKO_PROJECTS_STORE, 'projectId')
    ensureStore(KUMIKO_UI_STATE_STORE, ['projectId', 'key'])
    const glyphs = ensureStore(KUMIKO_GLYPHS_STORE, ['projectId', 'glyphId'])
    for (const [name, keyPath, options] of GLYPH_INDEXES) {
      if (!glyphs.indexNames.contains(name)) {
        glyphs.createIndex(name, keyPath, options)
      }
    }
  },
}

export const upgradeDatabase = (
  database: IDBDatabase,
  transaction: IDBTransaction,
  oldVersion: number,
  upgrades: DatabaseUpgrades
) => {
  const first = Math.max(oldVersion + 1, FIRST_VERSION)
  for (let version = first; version <= database.version; version += 1) {
    const step = upgrades[version]
    if (!step) {
      throw new DatabaseUpgradeError(
        `No step upgrades the database to version ${version}.`
      )
    }
    step(database, transaction)
  }
}
