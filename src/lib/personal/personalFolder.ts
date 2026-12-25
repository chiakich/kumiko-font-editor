import type { GlyphLayerData } from '@/domain'
import {
  readBackup,
  writeBackup,
  type BackupFile,
} from '@/lib/personal/backupFile'
import { userNameToFileName } from '@/lib/fontFormats/ufoFileNames'

// UFO gives each program the part of `data` that is named after it.
export const PERSONAL_DIR = 'data/com.kumiko.fontEditor'
const DATA_FILE = 'personal.json'
const BACKUPS_DIR = 'backups/'
const VERSION = 1

// A missing value was never set, null was set to nothing. Fields that a newer
// version wrote stay as they are.
export type PersonalValues = Record<string, unknown>

export interface PersonalData {
  font: PersonalValues
  glyphs: Record<string, PersonalValues>
  // Only those of the masters in this UFO.
  backups: Record<string, GlyphLayerData[]>
}

// Text by path inside the folder.
export type FolderFiles = ReadonlyMap<string, string>

export interface ReadFolder extends PersonalData {
  // Damaged, or from a newer version. Nobody may write over these.
  unread: string[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const sortKeys = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sortKeys)
    : isRecord(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, sortKeys(value[key])])
        )
      : value

const toJson = (value: unknown) => JSON.stringify(sortKeys(value))

const readData = (text: string | undefined) => {
  if (text === undefined) return { font: {}, glyphs: {} }
  try {
    const data: unknown = JSON.parse(text)
    if (!isRecord(data) || data.version !== VERSION) return null
    const { font = {}, glyphs = {} } = data
    return isRecord(font) &&
      isRecord(glyphs) &&
      Object.values(glyphs).every(isRecord)
      ? { font, glyphs: glyphs as Record<string, PersonalValues> }
      : null
  } catch {
    return null
  }
}

const BACKUP_PATH = /^backups\/[^/]+\/(\d+)\.glif$/
const numberOf = (path: string) => Number(BACKUP_PATH.exec(path)?.[1])

// Two computers may both have made one with the same name.
const withFreeId = (
  { glyphId, layer }: BackupFile,
  used: Set<string>
): BackupFile => {
  let id = layer.id
  for (let count = 2; used.has(toJson([glyphId, id])); count += 1) {
    id = `${layer.id} (${count})`
  }
  used.add(toJson([glyphId, id]))
  return id === layer.id
    ? { glyphId, layer }
    : { glyphId, layer: { ...layer, id, name: id } }
}

const listBackupFiles = (files: FolderFiles) => {
  const used = new Set<string>()
  return [...files]
    .filter(([path]) => BACKUP_PATH.test(path))
    .sort(([a], [b]) => numberOf(a) - numberOf(b) || (a < b ? -1 : 1))
    .map(([path, text]) => {
      const backup = readBackup(text, path)
      return { path, backup: backup && withFreeId(backup, used) }
    })
}

export const readPersonalFolder = (files: FolderFiles): ReadFolder => {
  const data = readData(files.get(DATA_FILE))
  const unread = data ? [] : [DATA_FILE]
  const backups = new Map<string, GlyphLayerData[]>()
  for (const { path, backup } of listBackupFiles(files)) {
    if (!backup) {
      unread.push(path)
      continue
    }
    const layers = backups.get(backup.glyphId) ?? []
    backups.set(backup.glyphId, [...layers, backup.layer])
  }
  return {
    font: data?.font ?? {},
    glyphs: data?.glyphs ?? {},
    backups: Object.fromEntries(backups),
    unread,
  }
}

const hasValues = (values: PersonalValues) =>
  Object.values(values).some((value) => value !== undefined)

// A line for each glyph, so that two copies can be put together line by line.
const writeData = ({ font, glyphs }: Omit<PersonalData, 'backups'>) => {
  const names = Object.keys(glyphs)
    .filter((name) => hasValues(glyphs[name]!))
    .sort()
  if (names.length === 0 && !hasValues(font)) return null
  const lines = names.map(
    (name) => `    ${JSON.stringify(name)}: ${toJson(glyphs[name])}`
  )
  return [
    '{',
    `  "version": ${VERSION},`,
    `  "font": ${toJson(font)},`,
    lines.length > 0
      ? `  "glyphs": {\n${lines.join(',\n')}\n  }`
      : '  "glyphs": {}',
    '}',
    '',
  ].join('\n')
}

const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/'))

const readBack = (backup: BackupFile) =>
  readBackup(writeBackup(backup), '')?.layer

const writeBackups = (
  backups: PersonalData['backups'],
  before: FolderFiles,
  after: Map<string, string>
) => {
  const former = listBackupFiles(before)
  const dirs = new Map<string, string>()
  const files = new Map<string, { path: string; layer: GlyphLayerData }>()
  const usedNumbers = new Map<string, number>()
  for (const { path, backup } of former) {
    const dir = dirOf(path)
    usedNumbers.set(dir, Math.max(usedNumbers.get(dir) ?? 0, numberOf(path)))
    if (!backup) continue
    const { glyphId, layer } = backup
    if (!dirs.has(glyphId)) dirs.set(glyphId, dir)
    files.set(toJson([glyphId, layer.id]), { path, layer })
    after.delete(path)
  }
  const usedDirs = new Set(
    [...before.keys()].map((path) => (path.split('/')[1] ?? '').toLowerCase())
  )
  for (const glyphId of Object.keys(backups).sort()) {
    for (const layer of backups[glyphId]!) {
      const known = files.get(toJson([glyphId, layer.id]))
      if (known) {
        // Reading and writing it again may move a digit in what is the same.
        const text =
          toJson(known.layer) === toJson(readBack({ glyphId, layer }))
            ? before.get(known.path)!
            : writeBackup({ glyphId, layer })
        after.set(known.path, text)
        continue
      }
      let dir = dirs.get(glyphId)
      if (!dir) {
        const name = userNameToFileName(glyphId, usedDirs)
        usedDirs.add(name.toLowerCase())
        dir = `${BACKUPS_DIR}${name}`
        dirs.set(glyphId, dir)
      }
      const number = (usedNumbers.get(dir) ?? 0) + 1
      usedNumbers.set(dir, number)
      after.set(`${dir}/${number}.glif`, writeBackup({ glyphId, layer }))
    }
  }
}

export interface WrittenFolder {
  files: Map<string, string>
  // Left as they are although there was something to write into them.
  unwritten: string[]
}

export const writePersonalFolder = (
  data: PersonalData,
  before: FolderFiles
): WrittenFolder => {
  const files = new Map(before)
  const unwritten: string[] = []
  const text = writeData(data)
  if (readData(before.get(DATA_FILE)) === null) {
    if (text) unwritten.push(DATA_FILE)
  } else if (text) {
    files.set(DATA_FILE, text)
  } else {
    files.delete(DATA_FILE)
  }
  writeBackups(data.backups, before, files)
  return { files, unwritten }
}
