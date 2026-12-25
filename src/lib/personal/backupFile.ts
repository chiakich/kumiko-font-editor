import type { GlyphLayerData } from '@/domain'
import { canonicalJson } from '@/lib/git/derivedPlistMerge'
import { parseGlifText, serializeGlifRecord } from '@/lib/fontFormats/ufoGlif'
import { toUfoLayerContent } from '@/lib/fontFormats/ufoLayerContent'
import {
  buildBoundsResolver,
  glyphRecordToLayerContent,
} from '@/lib/fontFormats/ufoFormat'
import type { UfoGlyphRecord } from '@/lib/fontFormats/ufoTypes'
import { toKumikoLayerContentRecord } from '@/lib/project/kumikoFontDataAdapter'
import { withStrokes } from '@/lib/strokes/strokeRecords'

const BACKUP_KEY = 'com.kumiko.fontEditor.backup'

const DRAWN_FIELDS = [
  'paths',
  'componentRefs',
  'anchors',
  'guidelines',
] as const
// What a glif has no place for, or not in every case.
const ITEM_FIELDS = [
  'name',
  'color',
  'autoAlign',
  'customData',
  'sourceData',
] as const

type Drawn = Pick<GlyphLayerData, (typeof DRAWN_FIELDS)[number]>
type Extras = Partial<Record<keyof Drawn, Record<number, object>>>

export interface BackupFile {
  glyphId: string
  layer: GlyphLayerData
}

const withRecordFields = (
  record: Omit<
    UfoGlyphRecord,
    'projectId' | 'ufoId' | 'layerId' | 'dirty' | 'dirtyIndex' | 'updatedAt'
  >
): UfoGlyphRecord => ({
  ...record,
  projectId: '',
  ufoId: '',
  layerId: '',
  dirty: false,
  dirtyIndex: 0,
  updatedAt: 0,
})

type ItemValues = Partial<Record<(typeof ITEM_FIELDS)[number], unknown>>

const readDrawn = (record: UfoGlyphRecord): Drawn => {
  const content = glyphRecordToLayerContent(
    record,
    buildBoundsResolver([record])
  )
  return {
    paths: content.paths,
    componentRefs: content.componentRefs,
    anchors: content.anchors,
    guidelines: content.guidelines,
  }
}

const listExtras = (layer: Drawn, read: Drawn): Extras => {
  const extras: Extras = {}
  for (const field of DRAWN_FIELDS) {
    layer[field].forEach((item: ItemValues, index) => {
      const other: ItemValues = read[field][index] ?? {}
      const differing = ITEM_FIELDS.filter(
        (key) =>
          canonicalJson(item[key] ?? null) !== canonicalJson(other[key] ?? null)
      )
      if (differing.length === 0) return
      extras[field] = {
        ...extras[field],
        [index]: Object.fromEntries(
          differing.map((key) => [key, item[key] ?? null])
        ),
      }
    })
  }
  return extras
}

const withExtras = <T extends object>(
  items: T[],
  extras: Record<number, object> = {}
) => items.map((item, index) => ({ ...item, ...extras[index] }))

export const writeBackup = ({ glyphId, layer }: BackupFile) => {
  const rest: Partial<GlyphLayerData> = { ...layer }
  for (const field of DRAWN_FIELDS) delete rest[field]
  delete rest.visible
  delete rest.locked
  const drawn = withRecordFields({
    glyphName: glyphId,
    fileName: '',
    sourceHash: null,
    unicodes: [],
    advance: { width: layer.metrics.width, height: null },
    ...toUfoLayerContent(toKumikoLayerContentRecord(layer)),
    note: null,
    image: null,
    lib: withStrokes(null, layer.paths),
    glifStyle: null,
  })
  const items = listExtras(layer, readDrawn(drawn))
  return serializeGlifRecord({
    ...drawn,
    lib: { ...drawn.lib, [BACKUP_KEY]: JSON.stringify({ layer: rest, items }) },
  })
}

// null for a file that is no backup of ours.
export const readBackup = (
  text: string,
  fileName: string
): BackupFile | null => {
  try {
    const record = withRecordFields(parseGlifText(text, fileName))
    const stored: { layer: GlyphLayerData; items: Extras } = JSON.parse(
      String(record.lib?.[BACKUP_KEY])
    )
    if (typeof stored.layer.id !== 'string' || !stored.layer.metrics) {
      return null
    }
    const { items } = stored
    const drawn = readDrawn(record)
    return {
      glyphId: record.glyphName,
      layer: {
        ...stored.layer,
        type: 'backup',
        paths: withExtras(drawn.paths, items.paths),
        componentRefs: withExtras(drawn.componentRefs, items.componentRefs),
        anchors: withExtras(drawn.anchors, items.anchors),
        guidelines: withExtras(drawn.guidelines, items.guidelines),
      },
    }
  } catch {
    return null
  }
}
