import { REVIEW_KEY } from '@/lib/glyph/glyphReview'
import type {
  KumikoGlyphLayerRecord,
  KumikoGlyphRecord,
} from '@/lib/project/kumikoProjectTypes'

export type FieldPlace =
  // The finished font, or the next designer, needs it: always in its files.
  | 'font'
  // Only helps one person to work: kept in a folder of its own, not sent.
  | 'personal'
  // How the window looked: not kept with the font at all.
  | 'view'
  // Made again from the other fields.
  | 'derived'
  // Where and when the record was read or written.
  | 'bookkeeping'

// A new field does not compile before it has a place here.
export const GLYPH_FIELD_PLACES: Record<keyof KumikoGlyphRecord, FieldPlace> = {
  schemaVersion: 'bookkeeping',
  projectId: 'bookkeeping',
  glyphId: 'font',
  displayName: 'font',
  unicodes: 'font',
  production: 'font',
  export: 'font',
  category: 'font',
  subCategory: 'font',
  status: 'personal',
  color: 'personal',
  note: 'font',
  leftMetricsKey: 'font',
  rightMetricsKey: 'font',
  widthMetricsKey: 'font',
  layerOrder: 'font',
  layers: 'font',
  componentGlyphIds: 'derived',
  hasDrawableContent: 'derived',
  unicodeKeys: 'derived',
  componentRefKeys: 'derived',
  comments: 'font',
  customData: 'font',
  sourceData: 'font',
  exportDirty: 'bookkeeping',
  syncDirty: 'bookkeeping',
  exportedDigest: 'bookkeeping',
  syncedDigest: 'bookkeeping',
  updatedAt: 'bookkeeping',
}

// Of a layer that belongs to the font. A backup is personal as a whole.
export const LAYER_FIELD_PLACES: Record<
  keyof KumikoGlyphLayerRecord,
  FieldPlace
> = {
  id: 'font',
  name: 'font',
  type: 'font',
  associatedMasterId: 'font',
  braceLocation: 'font',
  bracketAxisRules: 'font',
  outlineKind: 'derived',
  paths: 'font',
  componentRefs: 'font',
  anchors: 'font',
  guidelines: 'font',
  metrics: 'font',
  verticalMetrics: 'font',
  hints: 'font',
  color: 'personal',
  visible: 'view',
  locked: 'view',
  background: 'font',
  image: 'font',
  customData: 'font',
  sourceData: 'font',
}

// Everything else in there came with the font.
export const PERSONAL_CUSTOM_DATA_KEYS: readonly string[] = [REVIEW_KEY]

// What the browser keeps next to the project, by its key.
export const UI_VALUE_PLACES: Record<string, FieldPlace> = {
  begunGlyphs: 'personal',
  qualityDismissals: 'personal',
  faultHabits: 'personal',
  tracingImage: 'personal',
  tracingSheet: 'personal',
  projectUiState: 'view',
  referenceFont: 'view',
  'ufo-glyph-edit-times': 'view',
  projectMetadata: 'bookkeeping',
  glyphsPackage: 'font',
}
