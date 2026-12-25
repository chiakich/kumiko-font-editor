import i18n from '@/i18n'
import {
  loadProjectDraftMetadata,
  saveProjectDraft,
} from '@/lib/project/projectRepository'
import type { KumikoProjectSummary } from '@/lib/project/projectTypes'
import type { FontData, GlyphData, GlyphLayerData, PathData } from '@/domain'

export interface CreatedKumikoProject {
  id: string
  title: string
  fontData: FontData
  projectMetadata: Record<string, unknown> | null
  projectSourceFormat: KumikoProjectSummary['projectSourceFormat']
  projectRoundTripFormat: KumikoProjectSummary['projectRoundTripFormat']
  summary: KumikoProjectSummary
}

const DEFAULT_LAYER_ID = 'public.default'
const DEFAULT_UNITS_PER_EM = 1000

// The em box that most CJK fonts have.
const DEFAULT_ASCENDER = 880
const DEFAULT_DESCENDER = -120

const makeRectangle = (
  id: string,
  [left, bottom, right, top]: number[],
  isHole = false
): PathData => {
  const corners = [
    [left, bottom],
    [right, bottom],
    [right, top],
    [left, top],
  ]
  return {
    id,
    closed: true,
    nodes: (isHole ? corners.toReversed() : corners).map(([x, y], index) => ({
      id: `${id}-${index}`,
      kind: 'oncurve',
      segmentType: 'line',
      x,
      y,
    })),
  }
}

// Apps show this box for characters that the font does not have.
const createNotdefLayer = (): GlyphLayerData => ({
  id: DEFAULT_LAYER_ID,
  name: DEFAULT_LAYER_ID,
  type: 'master',
  associatedMasterId: DEFAULT_LAYER_ID,
  paths: [
    makeRectangle('outer', [100, -20, 900, 780]),
    makeRectangle('inner', [150, 30, 850, 730], true),
  ],
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { width: DEFAULT_UNITS_PER_EM, lsb: 100, rsb: 100 },
})

const createNotdefGlyph = (): GlyphData => ({
  id: '.notdef',
  name: '.notdef',
  unicodes: [],
  production: null,
  activeLayerId: DEFAULT_LAYER_ID,
  layerOrder: [DEFAULT_LAYER_ID],
  layers: {
    [DEFAULT_LAYER_ID]: createNotdefLayer(),
  },
})

const createBlankFontData = (familyName: string): FontData => ({
  glyphOrder: ['.notdef'],
  glyphs: {
    '.notdef': createNotdefGlyph(),
  },
  fontInfo: {
    familyName,
    versionMajor: 1,
    versionMinor: 0,
    customData: {},
  },
  unitsPerEm: DEFAULT_UNITS_PER_EM,
  lineMetricsHorizontalLayout: {
    ascender: { value: DEFAULT_ASCENDER },
    descender: { value: DEFAULT_DESCENDER },
  },
  settings: {
    fontType: 'static',
    outlineType: 'cubic',
  },
})

const createProjectId = () =>
  `kumiko-${
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  }`

export const createNewBlankProject = async (
  title: string
): Promise<CreatedKumikoProject> => {
  const now = Date.now()
  const trimmedTitle = title.trim() || 'Untitled Font'
  const fontData = createBlankFontData(trimmedTitle)
  const summary = await saveProjectDraft({
    id: createProjectId(),
    title: trimmedTitle,
    lastModified: now,
    createdAt: now,
    updatedAt: now,
    sourceName: null,
    sourceType: 'local',
    githubSource: null,
    fontData,
    projectMetadata: { familyName: trimmedTitle },
    projectSourceData: null,
    projectSourceFormat: null,
    projectRoundTripFormat: null,
    projectGlyphsPackage: null,
    projectUiState: {
      selectedGlyphId: '.notdef',
      selectedLayerId: DEFAULT_LAYER_ID,
      activeMasterId: null,
      editLocation: null,
      overviewSectionId: 'all',
      overviewTopGlyphId: null,
      overviewGridState: null,
    },
  })
  const draft = await loadProjectDraftMetadata(summary.id)
  if (!draft?.fontData) {
    throw new Error(i18n.t('home.createdNotFound'))
  }

  return {
    id: draft.id,
    title: draft.title,
    fontData: draft.fontData,
    projectMetadata: draft.projectMetadata ?? null,
    projectSourceFormat: draft.projectSourceFormat ?? null,
    projectRoundTripFormat: draft.projectRoundTripFormat ?? null,
    summary,
  }
}
