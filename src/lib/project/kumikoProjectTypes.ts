import type { GitHubSyncTarget } from '@/lib/github/sync/types'
import type { Designspace } from '@/lib/fontFormats/designspace'
import type {
  GlifFileStyle,
  UfoTextStyle,
} from '@/lib/fontFormats/ufoTextStyle'
import type {
  DevelopmentStatusDefinition,
  FontAxes,
  FontData,
  FontExportInstance,
  FontInfo,
  FontProjectSettings,
  FontSource,
  GlyphComment,
  GlyphComponentRef,
  GlyphLayerData,
  GlyphLayerContent,
  KumikoColor,
  KerningGroup,
  KerningPair,
} from '@/domain'
import type { OpenTypeFeaturesState } from '@/lib/openTypeFeatures/types'
import type { ComponentMatrix } from '@/domain/componentTransform'

export type KumikoProjectSourceFormat =
  | 'glyphs'
  | 'glyphspackage'
  | 'ufo'
  | 'designspace'
  | 'ttf'
  | 'otf'
  | 'woff'
  | 'woff2'

export interface KumikoProjectSourceData {
  glyphs?: {
    formatVersion?: 2 | 3
    packageName?: string | null
    repoPath?: string | null
    // Older projects did not read the axes, copyright, designer and so on.
    isFullyRead?: boolean
    documentFields?: Record<string, unknown>
    fontMasterFields?: Record<string, Record<string, unknown>>
    marks?: Record<string, string>
  }
  ufo?: {
    designspace?: Designspace | null
    designspacePath?: string | null
    // Older projects took glyphs that are not exported for exported ones.
    areSkippedGlyphsRead?: boolean
    ufos?: Array<{
      ufoId: string
      relativePath: string
      // Of a master added in Kumiko, whose id this UFO then has.
      isAddedMaster?: boolean
      defaultLayerId: string
      layers: Array<{ layerId: string; glyphDir: string }>
      contents: Record<string, string>
      // Glyph → file per background folder, where files may be named
      // differently. Absent in projects saved before this was kept.
      backgroundContents?: Record<string, Record<string, string>>
      glyphOrder: string[]
      metainfo?: Record<string, unknown> | null
      fontinfoExtra?: Record<string, unknown> | null
      libExtra?: Record<string, unknown> | null
      groupsExtra?: Record<string, unknown> | null
      kerningExtra?: Record<string, unknown> | null
      // Git blob SHA baseline for font-level files, keyed by repo path. Glyph
      // baselines live on each glyph record instead.
      remoteBlobShaByPath?: Record<string, string> | null
      // How this UFO's files were written, so rewriting them produces no
      // whitespace-only diff. See UfoTextStyle.
      textStyle?: UfoTextStyle | null
    }>
    lastSync?: GitHubSyncTarget | null
    // Git state has three separate meanings: the branch the project was
    // imported from (base), the branch currently materialized in IndexedDB,
    // and one or more submitted change drafts. `lastSync` remains the active
    // materialized branch for backwards compatibility; this records the two
    // collaboration roles that must survive switching away from a draft.
    gitCollaboration?: {
      base: GitHubSyncTarget
      changeDrafts: GitHubSyncTarget[]
    } | null
  }
  binary?: {
    format: 'ttf' | 'otf' | 'woff' | 'woff2'
    repoPath?: string | null
  }
}

export interface KumikoProjectRecord {
  schemaVersion: 1
  projectId: string
  title: string
  createdAt: number
  updatedAt: number
  sourceName?: string | null
  sourceType?: 'local' | 'github'
  sourceFormat?: KumikoProjectSourceFormat | null
  githubSource?: GitHubProjectSource | null
  fontInfo?: FontInfo
  unitsPerEm?: number
  axes?: FontAxes
  sources?: Record<string, FontSource>
  exportInstances?: FontExportInstance[]
  openTypeFeatures?: OpenTypeFeaturesState
  kerningGroups?: KerningGroup[]
  kerningPairs?: KerningPair[]
  kerningPairsByMaster?: Record<string, KerningPair[]>
  verticalKerningPairs?: KerningPair[]
  verticalKerningPairsByMaster?: Record<string, KerningPair[]>
  statusDefinitions?: DevelopmentStatusDefinition[]
  settings?: FontProjectSettings
  lineMetricsHorizontalLayout?: FontData['lineMetricsHorizontalLayout']
  glyphOrder: string[]
  exportDirty: 0 | 1
  syncDirty: 0 | 1
  exportedDigest?: string | null
  syncedDigest?: string | null
  sourceData?: KumikoProjectSourceData
}

export interface KumikoLayerSourceData {
  glyphs?: {
    fields?: Record<string, unknown>
  }
  ufo?: {
    ufoId?: string
    layerId?: string
    glyphDir?: string
    fileName?: string
    sourceHash?: string | null
    remoteBlobSha?: string | null
    note?: string | null
    lib?: Record<string, unknown> | null
    // Producers disagree within one UFO (a font can carry glyphs written by
    // both Glyphs and fontTools), so this is remembered per file.
    glifStyle?: GlifFileStyle | null
    // The substitute glyph a bracket layer was read from.
    glyphName?: string
  }
}

export interface KumikoGlyphLayerRecord extends Omit<
  GlyphLayerData,
  'components' | 'type' | 'sourceData' | 'componentRefs' | 'background'
> {
  type: 'master' | 'backup' | 'brace' | 'bracket'
  outlineKind: 'cubic' | 'quadratic'
  componentRefs: KumikoGlyphComponentRefRecord[]
  background?: KumikoGlyphLayerContentRecord | null
  sourceData?: KumikoLayerSourceData
}

export interface KumikoGlyphComponentRefRecord extends Omit<
  GlyphComponentRef,
  | 'transform'
  | 'x'
  | 'y'
  | 'scaleX'
  | 'scaleY'
  | 'rotation'
  | 'xyScale'
  | 'yxScale'
> {
  transform: ComponentMatrix
}

export interface KumikoGlyphLayerContentRecord extends Omit<
  GlyphLayerContent,
  'componentRefs'
> {
  componentRefs: KumikoGlyphComponentRefRecord[]
}

export interface KumikoGlyphSourceData {
  glyphs?: {
    fields?: Record<string, unknown>
  }
  ufo?: {
    fileName?: string
    sourceHash?: string | null
    // Superseded by remoteBlobShaByUfoId; kept so pre-migration records still
    // read, and migrated on the next commit.
    remoteBlobSha?: string | null
    // A glyph writes one .glif per master, so the git baseline is per UFO.
    remoteBlobShaByUfoId?: Record<string, string> | null
  }
}

export interface KumikoGlyphRecord {
  schemaVersion: 1
  projectId: string
  // Stable canonical glyph name used by glyphOrder, components, UFO contents,
  // and Glyphs glyphname. User-facing labels belong in displayName.
  glyphId: string
  displayName?: string | null
  unicodes: string[]
  production?: string | null
  export?: boolean
  category?: string | null
  subCategory?: string | null
  status?: number | null
  color?: KumikoColor | null
  note?: string | null
  leftMetricsKey?: string | null
  rightMetricsKey?: string | null
  widthMetricsKey?: string | null
  layerOrder: string[]
  layers: Record<string, KumikoGlyphLayerRecord>
  componentGlyphIds: string[]
  hasDrawableContent: boolean
  unicodeKeys: string[]
  componentRefKeys: string[]
  comments?: GlyphComment[]
  customData?: Record<string, unknown>
  sourceData?: KumikoGlyphSourceData
  exportDirty: 0 | 1
  syncDirty: 0 | 1
  exportedDigest?: string | null
  syncedDigest?: string | null
  updatedAt: number
}

export type KumikoGlyphStoreRecord = KumikoGlyphRecord

export type KumikoGlyphSyncMetadata = Pick<
  KumikoGlyphRecord,
  'projectId' | 'glyphId' | 'sourceData' | 'syncDirty'
>

export type KumikoGlyphMetadataRecord = Pick<
  KumikoGlyphRecord,
  | 'projectId'
  | 'glyphId'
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
  | 'layerOrder'
  | 'componentGlyphIds'
  | 'hasDrawableContent'
  | 'comments'
  | 'customData'
  | 'sourceData'
>

export interface KumikoGlyphSpecialLayerMetadata {
  projectId: string
  glyphId: string
  layerId: string
  name: string
  type: 'brace' | 'bracket'
  braceLocation?: Record<string, number> | null
  bracketAxisRules?: Record<string, { min?: number; max?: number }> | null
}

// Which layers a glyph has and which of them carry background content. The
// export manifest needs this to know which background .glif files it will
// actually write, and it must answer that without loading any outline.
export interface KumikoGlyphLayerPresence {
  layerOrder: string[]
  // ufoId is set when the outlines came from a UFO.
  layers: Record<
    string,
    Pick<KumikoGlyphLayerRecord, 'type' | 'associatedMasterId'> & {
      hasBackground: boolean
      ufoId?: string
    }
  >
}

export interface KumikoUiStateRecord {
  projectId: string
  key: string
  value: unknown
}

export type KumikoGlyphPrimaryKey = [projectId: string, glyphId: string]

export interface GitHubProjectSource {
  owner: string
  repo: string
  ref: string
  defaultBranch: string
  repoUrl: string
  zipballUrl: string
  archiveRoot: string
  commitSha?: string | null
}
