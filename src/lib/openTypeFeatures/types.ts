export type OpenTypeTableTag = 'GSUB' | 'GPOS' | 'GDEF'

export type FeatureOrigin =
  | 'manual'
  | 'auto'
  | 'imported'
  | 'synthetic'
  | 'mixed'

export type LookupOrigin =
  | 'manual'
  | 'auto'
  | 'imported'
  | 'unsupported'
  | 'generated'

export type ExportPolicy =
  | 'rebuild-managed-layout-tables'
  | 'preserve-compiled-layout-tables'
  | 'drop-unsupported-and-rebuild'

export interface FontFingerprint {
  glyphOrderHash: string
  cmapHash: string
  unitsPerEm: number
  glyphCount: number
}

export interface LanguageSystem {
  id: string
  script: string
  language: string
}

/**
 * One block of raw FEA source. Snippets are the storage granularity for
 * hand-written / imported feature code, mirroring the Glyphs model of
 * per-feature code plus named prefixes: a 'feature' snippet holds one
 * complete `feature xxxx { ... } xxxx;` block, a 'prefix' snippet holds the
 * top-level statements between feature blocks (classes, languagesystems,
 * GDEF, standalone lookups).
 */
export interface RawFeatureSnippet {
  id: string
  kind: 'prefix' | 'feature'
  /** Feature tag when kind === 'feature'. */
  tag?: string
  /** Display name, e.g. an imported Glyphs prefix name. */
  name?: string
  text: string
  /**
   * Disabled snippets stay in the raw source but are excluded from
   * classification and generated FEA output (mirrors Glyphs' disabled
   * feature toggle).
   */
  disabled?: boolean
  meta?: Record<string, unknown>
}

export interface FeatureParamName {
  text: string
  nameId?: number
}

export interface StylisticSetFeatureParams {
  kind: 'stylisticSet'
  names: FeatureParamName[]
}

export interface CharacterVariantFeatureParams {
  kind: 'characterVariant'
  featUiLabelNames: FeatureParamName[]
  featUiTooltipTextNames: FeatureParamName[]
  sampleTextNames: FeatureParamName[]
  paramUiLabelNames: FeatureParamName[]
  characters: number[]
}

export interface SizeFeatureParams {
  kind: 'size'
  designSize: number
  subfamilyIdentifier: number
  subfamilyNames: FeatureParamName[]
  rangeStart: number
  rangeEnd: number
}

export type FeatureParams =
  | StylisticSetFeatureParams
  | CharacterVariantFeatureParams
  | SizeFeatureParams

export interface FeatureRecord {
  id: string
  tag: string
  label?: string
  isActive: boolean
  entries: FeatureEntry[]
  featureParams?: FeatureParams
  origin: FeatureOrigin
  meta?: Record<string, unknown>
}

export interface FeatureEntry {
  id: string
  script: string
  language: string
  lookupIds: string[]
}

export type GsubLookupType =
  | 'singleSubst'
  | 'multipleSubst'
  | 'alternateSubst'
  | 'ligatureSubst'
  | 'contextSubst'
  | 'chainingContextSubst'
  | 'extensionSubst'
  | 'reverseChainingSingleSubst'

export type GposLookupType =
  | 'singlePos'
  | 'pairPos'
  | 'cursivePos'
  | 'markToBasePos'
  | 'markToLigaturePos'
  | 'markToMarkPos'
  | 'contextPos'
  | 'chainingContextPos'
  | 'extensionPos'

export interface LookupFlagIR {
  rightToLeft?: boolean
  ignoreBaseGlyphs?: boolean
  ignoreLigatures?: boolean
  ignoreMarks?: boolean
  markAttachmentType?: boolean
  useMarkFilteringSet?: boolean
}

export interface LookupRecord {
  id: string
  name: string
  table: 'GSUB' | 'GPOS'
  lookupType: GsubLookupType | GposLookupType
  lookupFlag: LookupFlagIR
  markAttachmentClassId?: string
  markFilteringSetClassId?: string
  rules: Rule[]
  editable: boolean
  origin: LookupOrigin
  meta?: Record<string, unknown>
  provenance?: SourceProvenance
  diagnostics?: FeatureDiagnostic[]
}

export type GlyphSelector =
  | { kind: 'glyph'; glyph: string }
  | { kind: 'class'; classId: string }

export interface RuleMeta {
  origin: FeatureOrigin
  generator?: AutoFeatureGeneratorName
  confidence?: 'high' | 'medium' | 'low'
  userOverridden?: boolean
  locked?: boolean
  dirty?: boolean
  // Pairs before this one do not share a subtable with it.
  startsSubtable?: boolean
  reason?: string
  provenance?: SourceProvenance
}

export interface SingleSubstitutionRule {
  id: string
  kind: 'singleSubstitution'
  target: GlyphSelector
  replacement: string
  meta: RuleMeta
}

export interface MultipleSubstitutionRule {
  id: string
  kind: 'multipleSubstitution'
  target: string
  replacement: string[]
  meta: RuleMeta
}

export interface AlternateSubstitutionRule {
  id: string
  kind: 'alternateSubstitution'
  target: string
  alternates: string[]
  meta: RuleMeta
}

export interface LigatureSubstitutionRule {
  id: string
  kind: 'ligatureSubstitution'
  components: string[]
  replacement: string
  meta: RuleMeta
}

export interface ValueRecord {
  xPlacement?: number
  yPlacement?: number
  xAdvance?: number
  yAdvance?: number
}

export interface PairPositioningRule {
  id: string
  kind: 'pairPositioning'
  left: GlyphSelector
  right: GlyphSelector
  firstValue?: ValueRecord
  secondValue?: ValueRecord
  meta: RuleMeta
}

export interface SinglePositioningRule {
  id: string
  kind: 'singlePositioning'
  target: GlyphSelector
  value: ValueRecord
  meta: RuleMeta
}

export interface ContextInput {
  selector: GlyphSelector
  lookupIds?: string[]
}

export interface ContextualRule {
  id: string
  kind: 'contextualSubstitution' | 'contextualPositioning'
  mode: 'context' | 'chaining'
  backtrack: GlyphSelector[]
  input: ContextInput[]
  lookahead: GlyphSelector[]
  meta: RuleMeta
}

export interface ReverseChainingSingleSubstitutionRule {
  id: string
  kind: 'reverseChainingSingleSubstitution'
  backtrack: GlyphSelector[]
  target: GlyphSelector
  lookahead: GlyphSelector[]
  replacement: string
  meta: RuleMeta
}

export interface AnchorPoint {
  x: number
  y: number
}

export interface MarkToBaseRule {
  id: string
  kind: 'markToBase'
  baseGlyphs: GlyphSelector
  anchors: Record<string, AnchorPoint>
  meta: RuleMeta
}

export interface MarkToMarkRule {
  id: string
  kind: 'markToMark'
  baseMarks: GlyphSelector
  anchors: Record<string, AnchorPoint>
  meta: RuleMeta
}

export interface MarkToLigatureRule {
  id: string
  kind: 'markToLigature'
  ligatures: GlyphSelector
  componentAnchors: Array<Record<string, AnchorPoint>>
  meta: RuleMeta
}

export interface CursivePositioningRule {
  id: string
  kind: 'cursivePositioning'
  glyphs: GlyphSelector
  entryAnchor?: AnchorPoint
  exitAnchor?: AnchorPoint
  meta: RuleMeta
}

export type Rule =
  | SingleSubstitutionRule
  | MultipleSubstitutionRule
  | AlternateSubstitutionRule
  | LigatureSubstitutionRule
  | PairPositioningRule
  | SinglePositioningRule
  | ContextualRule
  | ReverseChainingSingleSubstitutionRule
  | MarkToBaseRule
  | MarkToMarkRule
  | MarkToLigatureRule
  | CursivePositioningRule

export type AutoFeatureGeneratorName =
  | 'glyph-name-ligature'
  | 'glyph-suffix'
  | 'localized-glyph'
  | 'small-caps'
  | 'numerals'
  | 'kerning-groups'
  | 'anchors'

export interface GlyphClass {
  id: string
  name: string
  glyphs: string[]
  origin: FeatureOrigin
  meta?: {
    userOverridden?: boolean
    generatedBy?: AutoFeatureGeneratorName
    sourceSectionId?: string
    classifiedFromRawFeatureText?: boolean
  }
}

export interface MarkClass {
  id: string
  name: string
  marks: MarkClassMember[]
}

export interface MarkClassMember {
  glyph: string
  anchor: AnchorPoint
}

export interface AnchorDefinition {
  id: string
  glyph: string
  name: string
  x: number
  y: number
}

export interface GdefState {
  glyphClasses?: {
    base?: string[]
    ligature?: string[]
    mark?: string[]
    component?: string[]
  }
  markGlyphSets?: GlyphClass[]
  markAttachClasses?: GlyphClass[]
  ligatureCarets?: LigatureCaret[]
}

export interface LigatureCaret {
  glyph: string
  carets: number[]
  format?: 'position' | 'pointIndex'
}

export interface SourceProvenance {
  table: OpenTypeTableTag
  script?: string
  language?: string
  featureTag?: string
  featureIndex?: number
  lookupIndex?: number
  subtableIndex?: number
  lookupType?: number
  subtableFormat?: number
}

export type FeatureSourceKind =
  | 'manual-fea'
  | 'ufo-fea'
  | 'glyphs-fea'
  | 'compiled-table'
  | 'generated-fea'

export type FeatureSourceOrigin =
  | 'manual-input'
  | 'ufo-import'
  | 'glyphs-import'
  | 'binary-import'
  | 'kumiko-generated'

export type FeatureSourceFormat = 'fea' | 'opentype-layout-table'

export type FeatureSourceStage =
  | 'source'
  | 'decompiled'
  | 'classified'
  | 'kumiko-model'
  | 'generated'

export type FeatureSourceStatus =
  | 'raw'
  | 'inventoried'
  | 'partially-classified'
  | 'classified'
  | 'unsupported'
  | 'generated'

export type FeatureSourcePreservationPolicy =
  | 'editable-rebuild'
  | 'preserve-if-unchanged'
  | 'drop-on-rebuild'
  | 'generated-output'

export type FeatureSourceTextRef = 'rawFeatureText'

export interface ClassifiedFeatureRecordRef {
  kind:
    | 'languageSystem'
    | 'feature'
    | 'lookup'
    | 'glyphClass'
    | 'markClass'
    | 'gdef'
    | 'unsupportedLookup'
    | 'diagnostic'
  id: string
  table?: OpenTypeTableTag
}

export interface FeatureSourceSection {
  id: string
  title: string
  kind: FeatureSourceKind
  origin: FeatureSourceOrigin
  format: FeatureSourceFormat
  stage: FeatureSourceStage
  status: FeatureSourceStatus
  table?: OpenTypeTableTag
  path?: string
  textRef?: FeatureSourceTextRef
  recordRefs: ClassifiedFeatureRecordRef[]
  preservationPolicy: FeatureSourcePreservationPolicy
  meta?: Record<string, unknown>
}

export interface UnsupportedLookup {
  id: string
  table: 'GSUB' | 'GPOS'
  lookupIndex: number
  lookupType: number
  subtableFormats: number[]
  reason: string
  rawSummary: string
  preserveMode: 'preserve-if-unchanged' | 'drop-on-rebuild'
  provenance: SourceProvenance
}

export interface FeatureDiagnostic {
  id: string
  severity: 'info' | 'warning' | 'error'
  message: string
  target:
    | { kind: 'feature'; featureId: string }
    | { kind: 'lookup'; lookupId: string }
    | { kind: 'rule'; ruleId: string }
    | { kind: 'class'; classId: string }
    | { kind: 'global' }
}

export interface AutoFeatureSuggestion {
  id: string
  featureTag: string
  lookup: LookupRecord
  glyphClasses?: GlyphClass[]
  markClasses?: MarkClass[]
  ruleIds: string[]
  confidence: 'high' | 'medium' | 'low'
  reason: string
  status: 'pending' | 'accepted' | 'ignored'
  // Set when the lookup is only for one language.
  languageSystem?: Pick<FeatureEntry, 'script' | 'language'>
}

export interface AutoFeatureConfig {
  enabled: boolean
  liga: boolean
  dlig: boolean
  rlig: boolean
  hlig: boolean
  locl: boolean
  salt: boolean
  stylisticSets: boolean
  smcp: boolean
  c2sc: boolean
  onum: boolean
  lnum: boolean
  pnum: boolean
  tnum: boolean
  sups: boolean
  subs: boolean
  ordn: boolean
  frac: boolean
  kern: boolean
  mark: boolean
  mkmk: boolean
}

export interface GlyphNamingConvention {
  ligatureSeparator: '_'
  suffixFeatureMap: Record<string, string>
  localizedSuffixPattern: 'loclXXX' | 'languageTagOnly' | 'custom'
  customLocalizedRegex?: string
}

// Read-only summary of a GSUB/GPOS FeatureVariations table: which axis
// regions swap which features for how many lookups. Kumiko does not
// reconstruct these into editable rules yet — the summary keeps the data
// visible instead of a bare "present" flag.
export interface FeatureVariationCondition {
  axisIndex: number
  // Resolved from fvar when available.
  axisTag: string | null
  // F2Dot14 normalized axis values (-1..1).
  min: number
  max: number
}

export interface FeatureVariationSubstitution {
  featureIndex: number
  featureTag: string | null
  alternateLookupCount: number
}

export interface FeatureVariationRecordSummary {
  conditions: FeatureVariationCondition[]
  substitutions: FeatureVariationSubstitution[]
}

export interface FeatureVariationsSummary {
  table: 'GSUB' | 'GPOS'
  records: FeatureVariationRecordSummary[]
}

export interface OpenTypeFeaturesState {
  irVersion: string
  fontFingerprint: FontFingerprint | null
  languagesystems: LanguageSystem[]
  features: FeatureRecord[]
  lookups: LookupRecord[]
  glyphClasses: GlyphClass[]
  markClasses: MarkClass[]
  anchors: AnchorDefinition[]
  gdef: GdefState | null
  unsupportedLookups: UnsupportedLookup[]
  sourceSections: FeatureSourceSection[]
  autoFeatureConfig: AutoFeatureConfig
  ignoredSuggestionIds: string[]
  exportPolicy: ExportPolicy
  // Read-only summaries of imported FeatureVariations tables (rvrn and
  // friends). Not reconstructed into editable rules; kept for display and
  // preservation awareness.
  featureVariations?: FeatureVariationsSummary[]
  /** Raw FEA source split into per-feature / per-prefix blocks. */
  rawFeatureSnippets?: RawFeatureSnippet[]
  /**
   * @deprecated Legacy single-blob raw FEA source. Only present in projects
   * persisted before rawFeatureSnippets existed; normalized into snippets on
   * load. Read through getRawFeatureText(), never directly.
   */
  rawFeatureText?: string
  diagnostics?: FeatureDiagnostic[]
}
