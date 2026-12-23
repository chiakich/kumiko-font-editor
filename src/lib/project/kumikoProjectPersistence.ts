import {
  KUMIKO_GLYPHS_STORE,
  KUMIKO_PROJECTS_STORE,
  KUMIKO_UI_STATE_STORE,
  openDatabase,
} from '@/lib/project/persistence'
import { readStoredGuidelines } from '@/lib/project/storedGuidelines'
import { normalizeUnicodeHex } from '@/lib/project/unicode'
import {
  createKumikoGlyphDigest,
  createKumikoProjectDigest,
  normalizeKumikoGlyphRecord,
} from '@/lib/project/kumikoFontDataAdapter'
import type {
  KumikoGlyphLayerPresence,
  KumikoGlyphPrimaryKey,
  KumikoGlyphMetadataRecord,
  KumikoGlyphRecord,
  KumikoGlyphSpecialLayerMetadata,
  KumikoGlyphSyncMetadata,
  KumikoProjectRecord,
  KumikoUiStateRecord,
} from '@/lib/project/kumikoProjectTypes'

const requestToPromise = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

const transactionDone = (transaction: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error)
  })

export const makeKumikoGlyphKey = (
  projectId: string,
  glyphId: string
): KumikoGlyphPrimaryKey => [projectId, glyphId]

const storageIndexKey = (projectId: string, value: string) =>
  `${projectId}\0${value}`

export type KumikoGlyphMetadataPatch = Partial<
  Pick<
    KumikoGlyphRecord,
    | 'displayName'
    | 'unicodes'
    | 'production'
    | 'export'
    | 'category'
    | 'subCategory'
    | 'status'
    | 'color'
    | 'note'
    | 'leftMetricsKey'
    | 'rightMetricsKey'
    | 'widthMetricsKey'
    | 'comments'
    | 'customData'
    | 'sourceData'
  >
>

export interface KumikoGlyphMetadataPatchInput {
  projectId: string
  glyphId: string
  patch: KumikoGlyphMetadataPatch
  updatedAt?: number
  exportDirty?: boolean | 0 | 1
  syncDirty?: boolean | 0 | 1
}

const normalizeGlyphRecordUnicodes = (
  unicodes: KumikoGlyphRecord['unicodes']
) => {
  const normalized = unicodes
    .map((unicode) => normalizeUnicodeHex(unicode))
    .filter((unicode): unicode is string => Boolean(unicode))
  return [...new Set(normalized)]
}

const putKumikoGlyphRecord = (
  store: IDBObjectStore,
  record: KumikoGlyphRecord
) => {
  store.put(normalizeKumikoGlyphRecord(record))
}

const normalizeLoadedGlyphRecord = (record: KumikoGlyphRecord | undefined) =>
  record ? normalizeKumikoGlyphRecord(record) : undefined

export const saveKumikoProjectRecord = async (record: KumikoProjectRecord) => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_PROJECTS_STORE, 'readwrite')
  transaction.objectStore(KUMIKO_PROJECTS_STORE).put(record)
  await transactionDone(transaction)
}

export const loadKumikoProjectRecord = async (projectId: string) => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_PROJECTS_STORE, 'readonly')
  const project = (await requestToPromise(
    transaction.objectStore(KUMIKO_PROJECTS_STORE).get(projectId)
  )) as KumikoProjectRecord | undefined
  return (
    project &&
    readStoredGuidelines(project, () =>
      loadKumikoUiValue(projectId, 'projectMetadata')
    )
  )
}

export const listKumikoProjectRecords = async () => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_PROJECTS_STORE, 'readonly')
  return requestToPromise(
    transaction.objectStore(KUMIKO_PROJECTS_STORE).getAll()
  ) as Promise<KumikoProjectRecord[]>
}

export const replaceKumikoProjectData = async (
  project: KumikoProjectRecord,
  glyphs: KumikoGlyphRecord[]
) => {
  const database = await openDatabase()
  const transaction = database.transaction(
    [KUMIKO_PROJECTS_STORE, KUMIKO_GLYPHS_STORE],
    'readwrite'
  )
  const projectStore = transaction.objectStore(KUMIKO_PROJECTS_STORE)
  const glyphStore = transaction.objectStore(KUMIKO_GLYPHS_STORE)

  projectStore.put(project)
  glyphStore.delete(
    IDBKeyRange.bound([project.projectId, ''], [project.projectId, '\uffff'])
  )
  for (const glyph of glyphs) {
    putKumikoGlyphRecord(glyphStore, glyph)
  }

  await transactionDone(transaction)
}

const listKumikoGlyphIdsForProject = async (projectId: string) => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readonly')
  const keys = (await requestToPromise(
    transaction
      .objectStore(KUMIKO_GLYPHS_STORE)
      .getAllKeys(IDBKeyRange.bound([projectId, ''], [projectId, '\uffff']))
  )) as Array<[string, string]>
  return keys.map(([, glyphId]) => glyphId)
}

export const replaceKumikoProjectDataInBatches = async (
  project: KumikoProjectRecord,
  glyphBatches: Iterable<KumikoGlyphRecord[]>
) => {
  const existingProject = await loadKumikoProjectRecord(project.projectId)
  // Glyphs are overwritten in place and the leftovers pruned afterwards rather
  // than cleared up front: the batches cannot share the project transaction
  // (IndexedDB commits one as soon as it goes idle), so clearing first would
  // leave a project with no glyphs at all if a later batch throws.
  const staleGlyphIds = new Set(
    existingProject ? await listKumikoGlyphIdsForProject(project.projectId) : []
  )

  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_PROJECTS_STORE, 'readwrite')
  transaction.objectStore(KUMIKO_PROJECTS_STORE).put(project)
  await transactionDone(transaction)

  try {
    for (const glyphs of glyphBatches) {
      await saveKumikoGlyphRecordBatch(glyphs)
      for (const glyph of glyphs) {
        staleGlyphIds.delete(glyph.glyphId)
      }
    }
  } catch (error) {
    // nothing existed to preserve, so drop the half-written project instead of
    // leaving an empty one behind (a failed import used to show up in the list)
    if (!existingProject) {
      await deleteKumikoProjectRecord(project.projectId)
    }
    throw error
  }

  await deleteKumikoGlyphRecordBatch(
    [...staleGlyphIds].map((glyphId) =>
      makeKumikoGlyphKey(project.projectId, glyphId)
    )
  )
}

export const patchKumikoProjectData = async (input: {
  projectId: string
  // Gets the record from the same transaction, so no other save fits between.
  updateProject: (current: KumikoProjectRecord | null) => KumikoProjectRecord
  glyphsToSave?: KumikoGlyphRecord[]
  glyphKeysToDelete?: KumikoGlyphPrimaryKey[]
  glyphMetadataPatches?: KumikoGlyphMetadataPatchInput[]
  uiStateToSave?: KumikoUiStateRecord[]
  failedGlyphs?: Map<string, unknown>
}) => {
  const failedGlyphs = new Map(input.failedGlyphs)
  const database = await openDatabase()
  const transaction = database.transaction(
    [KUMIKO_PROJECTS_STORE, KUMIKO_GLYPHS_STORE, KUMIKO_UI_STATE_STORE],
    'readwrite'
  )
  const projectStore = transaction.objectStore(KUMIKO_PROJECTS_STORE)
  const glyphStore = transaction.objectStore(KUMIKO_GLYPHS_STORE)
  const uiStore = transaction.objectStore(KUMIKO_UI_STATE_STORE)

  const current = (await requestToPromise(
    projectStore.get(input.projectId)
  )) as KumikoProjectRecord | undefined
  projectStore.put(input.updateProject(current ?? null))
  for (const glyph of input.glyphsToSave ?? []) {
    putKumikoGlyphRecord(glyphStore, glyph)
  }
  for (const patchInput of input.glyphMetadataPatches ?? []) {
    try {
      const patched = await patchGlyphMetadataInStore(glyphStore, patchInput)
      if (patched) {
        putKumikoGlyphRecord(glyphStore, patched)
      }
    } catch (error) {
      failedGlyphs.set(patchInput.glyphId, error)
    }
  }
  // A renamed glyph that failed is stored only under its deleted old name.
  if (failedGlyphs.size === 0) {
    for (const key of input.glyphKeysToDelete ?? []) {
      glyphStore.delete(key)
    }
  }
  for (const record of input.uiStateToSave ?? []) {
    uiStore.put(record)
  }

  await transactionDone(transaction)
  return failedGlyphs
}

export const renameKumikoProjectRecord = async (
  projectId: string,
  title: string
) => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_PROJECTS_STORE, 'readwrite')
  const store = transaction.objectStore(KUMIKO_PROJECTS_STORE)
  const record = (await requestToPromise(store.get(projectId))) as
    | KumikoProjectRecord
    | undefined
  if (record) {
    store.put({ ...record, title, updatedAt: Date.now() })
  }
  await transactionDone(transaction)
}

// For changes made while opening, which must not undo a save made meanwhile.
export const patchUnchangedKumikoProject = async (
  {
    projectId,
    updatedAt,
  }: Pick<KumikoProjectRecord, 'projectId' | 'updatedAt'>,
  patch: Partial<KumikoProjectRecord>,
  glyphs: KumikoGlyphRecord[],
  uiState: KumikoUiStateRecord[]
) => {
  const database = await openDatabase()
  const transaction = database.transaction(
    [KUMIKO_PROJECTS_STORE, KUMIKO_GLYPHS_STORE, KUMIKO_UI_STATE_STORE],
    'readwrite'
  )
  const projectStore = transaction.objectStore(KUMIKO_PROJECTS_STORE)
  const current = (await requestToPromise(projectStore.get(projectId))) as
    | KumikoProjectRecord
    | undefined
  if (current?.updatedAt === updatedAt) {
    projectStore.put({ ...current, ...patch })
    const glyphStore = transaction.objectStore(KUMIKO_GLYPHS_STORE)
    glyphs.forEach((glyph) => putKumikoGlyphRecord(glyphStore, glyph))
    const uiStore = transaction.objectStore(KUMIKO_UI_STATE_STORE)
    uiState.forEach((record) => uiStore.put(record))
  }
  await transactionDone(transaction)
}

export const deleteKumikoProjectRecord = async (projectId: string) => {
  const database = await openDatabase()
  const transaction = database.transaction(
    [KUMIKO_PROJECTS_STORE, KUMIKO_GLYPHS_STORE, KUMIKO_UI_STATE_STORE],
    'readwrite'
  )
  transaction.objectStore(KUMIKO_PROJECTS_STORE).delete(projectId)
  transaction
    .objectStore(KUMIKO_GLYPHS_STORE)
    .delete(IDBKeyRange.bound([projectId, ''], [projectId, '\uffff']))
  transaction
    .objectStore(KUMIKO_UI_STATE_STORE)
    .delete(IDBKeyRange.bound([projectId, ''], [projectId, '\uffff']))
  await transactionDone(transaction)
}

export const saveKumikoGlyphRecord = async (record: KumikoGlyphRecord) => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readwrite')
  putKumikoGlyphRecord(transaction.objectStore(KUMIKO_GLYPHS_STORE), record)
  await transactionDone(transaction)
}

export const saveKumikoGlyphRecordBatch = async (
  records: KumikoGlyphRecord[]
) => {
  if (records.length === 0) {
    return
  }

  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readwrite')
  const store = transaction.objectStore(KUMIKO_GLYPHS_STORE)
  for (const record of records) {
    putKumikoGlyphRecord(store, record)
  }
  await transactionDone(transaction)
}

export const loadKumikoGlyphRecord = async (key: KumikoGlyphPrimaryKey) => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readonly')
  const record = (await requestToPromise(
    transaction.objectStore(KUMIKO_GLYPHS_STORE).get(key)
  )) as KumikoGlyphRecord | undefined
  return normalizeLoadedGlyphRecord(record)
}

export const loadKumikoGlyphRecords = async (keys: KumikoGlyphPrimaryKey[]) => {
  if (keys.length === 0) {
    return []
  }

  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readonly')
  const store = transaction.objectStore(KUMIKO_GLYPHS_STORE)
  const done = transactionDone(transaction)
  const records = await Promise.all(
    keys.map(
      (key) =>
        requestToPromise(store.get(key)) as Promise<
          KumikoGlyphRecord | undefined
        >
    )
  )
  await done
  return records
    .filter((record): record is KumikoGlyphRecord => Boolean(record))
    .map(normalizeKumikoGlyphRecord)
}

const patchGlyphMetadataInStore = async (
  store: IDBObjectStore,
  input: KumikoGlyphMetadataPatchInput
) => {
  const key = makeKumikoGlyphKey(input.projectId, input.glyphId)
  const storedRecord = (await requestToPromise(store.get(key))) as
    | KumikoGlyphRecord
    | undefined

  if (!storedRecord) {
    return null
  }
  const record = normalizeKumikoGlyphRecord(storedRecord)

  const unicodes = input.patch.unicodes
    ? normalizeGlyphRecordUnicodes(input.patch.unicodes)
    : record.unicodes
  const exportDirty =
    input.exportDirty === undefined
      ? record.exportDirty
      : input.exportDirty
        ? 1
        : 0
  const syncDirty =
    input.syncDirty === undefined ? record.syncDirty : input.syncDirty ? 1 : 0
  const nextRecord: KumikoGlyphRecord = {
    ...record,
    ...input.patch,
    glyphId: record.glyphId,
    projectId: record.projectId,
    layerOrder: record.layerOrder,
    layers: record.layers,
    componentGlyphIds: record.componentGlyphIds,
    componentRefKeys: record.componentRefKeys,
    unicodes,
    unicodeKeys: unicodes.map((unicode) =>
      storageIndexKey(record.projectId, unicode)
    ),
    exportDirty,
    syncDirty,
    updatedAt: input.updatedAt ?? Date.now(),
  }
  const normalizedNextRecord = normalizeKumikoGlyphRecord(nextRecord)
  const digest = createKumikoGlyphDigest(normalizedNextRecord)
  const persistedRecord: KumikoGlyphRecord = {
    ...normalizedNextRecord,
    exportedDigest: nextRecord.exportDirty ? record.exportedDigest : digest,
    syncedDigest: nextRecord.syncDirty ? record.syncedDigest : digest,
  }

  return persistedRecord
}

export const patchKumikoGlyphMetadata = async (
  input: KumikoGlyphMetadataPatchInput
) => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readwrite')
  const store = transaction.objectStore(KUMIKO_GLYPHS_STORE)
  const persistedRecord = await patchGlyphMetadataInStore(store, input)
  if (persistedRecord) {
    store.put(persistedRecord)
  }
  await transactionDone(transaction)
  return persistedRecord
}

export const listKumikoGlyphRecordsForProject = async (projectId: string) => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readonly')
  const index = transaction.objectStore(KUMIKO_GLYPHS_STORE).index('byProject')
  const records = (await requestToPromise(
    index.getAll(projectId)
  )) as KumikoGlyphRecord[]
  return records.map(normalizeKumikoGlyphRecord)
}

export const listLiveKumikoGlyphRecordsForProject = async (
  projectId: string
) => {
  return listKumikoGlyphRecordsForProject(projectId)
}

export const listKumikoGlyphSyncMetadataForProject = async (
  projectId: string
) => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readonly')
  const index = transaction.objectStore(KUMIKO_GLYPHS_STORE).index('byProject')
  const records: KumikoGlyphSyncMetadata[] = []
  await new Promise<void>((resolve, reject) => {
    const request = index.openCursor(projectId)
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) {
        resolve()
        return
      }
      const record = cursor.value as KumikoGlyphRecord
      records.push({
        projectId: record.projectId,
        glyphId: record.glyphId,
        sourceData: record.sourceData,
        syncDirty: record.syncDirty,
      })
      cursor.continue()
    }
    request.onerror = () => reject(request.error)
  })
  await transactionDone(transaction)
  return records
}

const toGlyphMetadataRecord = (
  record: KumikoGlyphRecord
): KumikoGlyphMetadataRecord => ({
  projectId: record.projectId,
  glyphId: record.glyphId,
  displayName: record.displayName,
  unicodes: record.unicodes,
  production: record.production,
  export: record.export,
  category: record.category,
  subCategory: record.subCategory,
  status: record.status,
  color: record.color,
  note: record.note,
  leftMetricsKey: record.leftMetricsKey,
  rightMetricsKey: record.rightMetricsKey,
  widthMetricsKey: record.widthMetricsKey,
  layerOrder: record.layerOrder,
  componentGlyphIds: record.componentGlyphIds,
  hasDrawableContent: record.hasDrawableContent,
  comments: record.comments,
  customData: record.customData,
  sourceData: record.sourceData,
})

const toGlyphSpecialLayerMetadata = (
  record: KumikoGlyphRecord
): KumikoGlyphSpecialLayerMetadata[] => {
  const records: KumikoGlyphSpecialLayerMetadata[] = []
  for (const layer of Object.values(record.layers)) {
    if (layer.type === 'brace' && layer.braceLocation) {
      records.push({
        projectId: record.projectId,
        glyphId: record.glyphId,
        layerId: layer.id,
        name: layer.name,
        type: 'brace',
        braceLocation: layer.braceLocation,
      })
    } else if (layer.type === 'bracket' && layer.bracketAxisRules) {
      records.push({
        projectId: record.projectId,
        glyphId: record.glyphId,
        layerId: layer.id,
        name: layer.name,
        type: 'bracket',
        bracketAxisRules: layer.bracketAxisRules,
      })
    }
  }
  return records
}

const toGlyphLayerPresence = (
  record: KumikoGlyphRecord
): KumikoGlyphLayerPresence => ({
  layerOrder: record.layerOrder,
  layers: Object.fromEntries(
    Object.entries(record.layers).map(([layerId, layer]) => [
      layerId,
      {
        hasBackground: Boolean(layer.background),
        ufoId: layer.sourceData?.ufo?.ufoId,
      },
    ])
  ),
})

// Walks every glyph record in a project once, handing each to the callers'
// projections. Reading a record deserializes its whole geometry, so the number
// of passes over this store — not the arithmetic done per record — is what a
// CJK-scale project pays for.
const scanKumikoGlyphRecords = async (
  projectId: string,
  visit: (record: KumikoGlyphRecord) => void
) => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readonly')
  const index = transaction.objectStore(KUMIKO_GLYPHS_STORE).index('byProject')
  await new Promise<void>((resolve, reject) => {
    const request = index.openCursor(projectId)
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) {
        resolve()
        return
      }
      visit(cursor.value as KumikoGlyphRecord)
      cursor.continue()
    }
    request.onerror = () => reject(request.error)
  })
  await transactionDone(transaction)
}

export const listKumikoGlyphMetadataForProject = async (projectId: string) => {
  const records: KumikoGlyphMetadataRecord[] = []
  await scanKumikoGlyphRecords(projectId, (record) => {
    records.push(toGlyphMetadataRecord(record))
  })
  return records
}

export const filterKumikoGlyphRecords = async (
  projectId: string,
  isWanted: (record: KumikoGlyphRecord) => boolean
) => {
  const records: KumikoGlyphRecord[] = []
  await scanKumikoGlyphRecords(projectId, (record) => {
    if (isWanted(record)) records.push(record)
  })
  return records
}

// Everything the UFO export manifest needs, from a single pass. Asking for these
// three projections separately meant three full reads of every glyph in the
// project, which cost several times more than writing the files.
export const listKumikoGlyphExportScanForProject = async (
  projectId: string
): Promise<{
  metadata: KumikoGlyphMetadataRecord[]
  specialLayers: KumikoGlyphSpecialLayerMetadata[]
  presence: Map<string, KumikoGlyphLayerPresence>
}> => {
  const metadata: KumikoGlyphMetadataRecord[] = []
  const specialLayers: KumikoGlyphSpecialLayerMetadata[] = []
  const presence = new Map<string, KumikoGlyphLayerPresence>()
  await scanKumikoGlyphRecords(projectId, (record) => {
    metadata.push(toGlyphMetadataRecord(record))
    specialLayers.push(...toGlyphSpecialLayerMetadata(record))
    presence.set(record.glyphId, toGlyphLayerPresence(record))
  })
  return { metadata, specialLayers, presence }
}

export const findKumikoGlyphRecordsByUnicode = async (
  projectId: string,
  unicodeHex: string
) => {
  const normalizedUnicode = normalizeUnicodeHex(unicodeHex)
  if (!normalizedUnicode) {
    return []
  }

  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readonly')
  const index = transaction
    .objectStore(KUMIKO_GLYPHS_STORE)
    .index('byUnicodeKey')
  const records = (await requestToPromise(
    index.getAll(`${projectId}\0${normalizedUnicode}`)
  )) as KumikoGlyphRecord[]
  return records.map(normalizeKumikoGlyphRecord)
}

export const findKumikoGlyphRecordsByComponentRef = async (
  projectId: string,
  componentGlyphId: string
) => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readonly')
  const index = transaction
    .objectStore(KUMIKO_GLYPHS_STORE)
    .index('byComponentRefKey')
  const records = (await requestToPromise(
    index.getAll(`${projectId}\0${componentGlyphId}`)
  )) as KumikoGlyphRecord[]
  return records.map(normalizeKumikoGlyphRecord)
}

export const findKumikoGlyphRecordsByDisplayName = async (
  projectId: string,
  displayName: string
) => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readonly')
  const index = transaction
    .objectStore(KUMIKO_GLYPHS_STORE)
    .index('byDisplayName')
  const records = (await requestToPromise(
    index.getAll([projectId, displayName])
  )) as KumikoGlyphRecord[]
  return records.map(normalizeKumikoGlyphRecord)
}

export const listExportDirtyKumikoGlyphRecords = async (projectId: string) => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readonly')
  const index = transaction
    .objectStore(KUMIKO_GLYPHS_STORE)
    .index('byProjectExportDirty')
  const records = (await requestToPromise(
    index.getAll([projectId, 1])
  )) as KumikoGlyphRecord[]
  return records.map(normalizeKumikoGlyphRecord)
}

export const listSyncDirtyKumikoGlyphRecords = async (projectId: string) => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readonly')
  const index = transaction
    .objectStore(KUMIKO_GLYPHS_STORE)
    .index('byProjectSyncDirty')
  const records = (await requestToPromise(
    index.getAll([projectId, 1])
  )) as KumikoGlyphRecord[]
  return records.map(normalizeKumikoGlyphRecord)
}

export const listKumikoGlyphIds = async (
  projectId: string
): Promise<Set<string>> => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readonly')
  const index = transaction.objectStore(KUMIKO_GLYPHS_STORE).index('byProject')
  const keys = (await requestToPromise(
    index.getAllKeys(projectId)
  )) as KumikoGlyphPrimaryKey[]
  return new Set(keys.map(([, glyphId]) => glyphId))
}

const listDirtyKumikoGlyphIds = async (
  projectId: string,
  indexName: 'byProjectExportDirty' | 'byProjectSyncDirty'
) => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readonly')
  const index = transaction.objectStore(KUMIKO_GLYPHS_STORE).index(indexName)
  const glyphIds: string[] = []
  await new Promise<void>((resolve, reject) => {
    const request = index.openKeyCursor(IDBKeyRange.only([projectId, 1]))
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) {
        resolve()
        return
      }
      const primaryKey = cursor.primaryKey
      if (Array.isArray(primaryKey) && typeof primaryKey[1] === 'string') {
        glyphIds.push(primaryKey[1])
      }
      cursor.continue()
    }
    request.onerror = () => reject(request.error)
  })
  await transactionDone(transaction)
  return glyphIds
}

export const listExportDirtyKumikoGlyphIds = async (projectId: string) =>
  listDirtyKumikoGlyphIds(projectId, 'byProjectExportDirty')

export const listSyncDirtyKumikoGlyphIds = async (projectId: string) =>
  listDirtyKumikoGlyphIds(projectId, 'byProjectSyncDirty')

export const getKumikoProjectDirtyState = async (projectId: string) => {
  const [project, exportDirtyGlyphIds, syncDirtyGlyphIds] = await Promise.all([
    loadKumikoProjectRecord(projectId),
    listExportDirtyKumikoGlyphIds(projectId),
    listSyncDirtyKumikoGlyphIds(projectId),
  ])

  return {
    projectExportDirty: project?.exportDirty === 1,
    projectSyncDirty: project?.syncDirty === 1,
    exportDirtyGlyphIds,
    syncDirtyGlyphIds,
    exportDirty: project?.exportDirty === 1 || exportDirtyGlyphIds.length > 0,
    syncDirty: project?.syncDirty === 1 || syncDirtyGlyphIds.length > 0,
  }
}

export const updateKumikoGlyphExportDirtyState = async (
  keys: KumikoGlyphPrimaryKey[],
  exportDirty: boolean | 0 | 1
) => {
  if (keys.length === 0) {
    return
  }

  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readwrite')
  const store = transaction.objectStore(KUMIKO_GLYPHS_STORE)
  const timestamp = Date.now()
  const exportDirtyValue = exportDirty ? 1 : 0

  for (const key of keys) {
    const record = (await requestToPromise(store.get(key))) as
      | KumikoGlyphRecord
      | undefined
    if (!record) {
      continue
    }
    const nextRecord: KumikoGlyphRecord = normalizeKumikoGlyphRecord({
      ...record,
      exportDirty: exportDirtyValue,
      updatedAt: timestamp,
    })
    putKumikoGlyphRecord(store, {
      ...nextRecord,
      exportedDigest: exportDirtyValue
        ? record.exportedDigest
        : createKumikoGlyphDigest(nextRecord),
    })
  }

  await transactionDone(transaction)
}

export const markKumikoProjectExportClean = async (
  projectId: string,
  options: { batchSize?: number } = {}
) => {
  const batchSize = options.batchSize ?? 256
  const [project, glyphMetadata] = await Promise.all([
    loadKumikoProjectRecord(projectId),
    listKumikoGlyphMetadataForProject(projectId),
  ])
  if (!project) {
    return
  }

  const timestamp = Date.now()
  for (let index = 0; index < glyphMetadata.length; index += batchSize) {
    const batch = glyphMetadata.slice(index, index + batchSize)
    await updateKumikoGlyphExportDirtyState(
      batch.map((glyph) => makeKumikoGlyphKey(projectId, glyph.glyphId)),
      false
    )
  }

  const nextProject: KumikoProjectRecord = {
    ...project,
    exportDirty: 0,
    updatedAt: timestamp,
  }
  await saveKumikoProjectRecord({
    ...nextProject,
    exportedDigest: createKumikoProjectDigest(nextProject),
  })
}

export const updateKumikoGlyphSyncDirtyState = async (
  keys: KumikoGlyphPrimaryKey[],
  syncDirty: boolean | 0 | 1
) => {
  if (keys.length === 0) {
    return
  }

  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readwrite')
  const store = transaction.objectStore(KUMIKO_GLYPHS_STORE)
  const timestamp = Date.now()
  const syncDirtyValue = syncDirty ? 1 : 0

  for (const key of keys) {
    const record = (await requestToPromise(store.get(key))) as
      | KumikoGlyphRecord
      | undefined
    if (!record) {
      continue
    }
    const nextRecord: KumikoGlyphRecord = normalizeKumikoGlyphRecord({
      ...record,
      syncDirty: syncDirtyValue,
      updatedAt: timestamp,
    })
    putKumikoGlyphRecord(store, {
      ...nextRecord,
      syncedDigest: syncDirtyValue
        ? record.syncedDigest
        : createKumikoGlyphDigest(nextRecord),
    })
  }

  await transactionDone(transaction)
}

// Checked and cleared in one transaction, so a save landing in between stays
// unsent.
export const markKumikoGlyphsSent = async (
  keys: KumikoGlyphPrimaryKey[],
  isSent: (record: KumikoGlyphRecord) => boolean
) => {
  if (keys.length === 0) {
    return
  }
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readwrite')
  const store = transaction.objectStore(KUMIKO_GLYPHS_STORE)
  const timestamp = Date.now()
  for (const key of keys) {
    const record = (await requestToPromise(store.get(key))) as
      | KumikoGlyphRecord
      | undefined
    if (!record || !isSent(record)) {
      continue
    }
    const nextRecord = normalizeKumikoGlyphRecord({
      ...record,
      syncDirty: 0,
      exportDirty: 0,
      updatedAt: timestamp,
    })
    const digest = createKumikoGlyphDigest(nextRecord)
    putKumikoGlyphRecord(store, {
      ...nextRecord,
      syncedDigest: digest,
      exportedDigest: digest,
    })
  }
  await transactionDone(transaction)
}

export const deleteKumikoGlyphRecordBatch = async (
  keys: KumikoGlyphPrimaryKey[]
) => {
  if (keys.length === 0) {
    return
  }

  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_GLYPHS_STORE, 'readwrite')
  const store = transaction.objectStore(KUMIKO_GLYPHS_STORE)
  for (const key of keys) {
    store.delete(key)
  }
  await transactionDone(transaction)
}

export const saveKumikoUiState = async (record: KumikoUiStateRecord) => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_UI_STATE_STORE, 'readwrite')
  transaction.objectStore(KUMIKO_UI_STATE_STORE).put(record)
  await transactionDone(transaction)
}

export const saveKumikoUiValue = async (
  projectId: string,
  key: string,
  value: unknown
) => {
  await saveKumikoUiState({ projectId, key, value })
}

export const loadKumikoUiState = async (projectId: string, key: string) => {
  const database = await openDatabase()
  const transaction = database.transaction(KUMIKO_UI_STATE_STORE, 'readonly')
  return requestToPromise(
    transaction.objectStore(KUMIKO_UI_STATE_STORE).get([projectId, key])
  ) as Promise<KumikoUiStateRecord | undefined>
}

export const loadKumikoUiValue = async <T>(projectId: string, key: string) => {
  const record = await loadKumikoUiState(projectId, key)
  return (record?.value as T | undefined) ?? null
}
