import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
// Leaf modules rather than the src/store barrel: see the note in ufoFormat.
import { getGlyphLayer } from '@/domain/glyphLayer'
import { getGlyphComponentGlyphIds } from '@/domain/glyphGeometryState'
import { canBeHabit, HABIT_KINDS } from '@/lib/qualityCheck/faultHabits'
import {
  listGlyphFaults,
  withoutDismissedFaults,
  withoutHabits,
} from '@/lib/qualityCheck/glyphFaults'
import {
  getGlyphCharacter,
  isHanGlyph,
} from '@/lib/qualityCheck/hanClassification'
import type {
  OutlineFault,
  OutlineFaultKind,
} from '@/lib/qualityCheck/outlineFaults'
import type {
  GlyphDismissals,
  QualityDismissals,
} from '@/lib/qualityCheck/qualityDismissals'
import { getPrimaryGlyphUnicode } from '@/lib/glyph/glyphUnicode'
import { isMeantOpen } from '@/lib/glyph/undrawnShapes'

export type QualityScope = 'changed' | 'current' | 'selected' | 'font'
export type QualityIssueSeverity = 'blocking' | 'warning' | 'info'
export type QualityIssueGroup =
  | 'outline'
  | 'coordinates'
  | 'metrics'
  | 'export'
  | 'component'

export interface QualityIssueText {
  key: string
  values?: Record<string, string | number>
}

export interface QualityIssue {
  id: string
  severity: QualityIssueSeverity
  group: QualityIssueGroup
  glyphId: string
  glyphLabel: string
  // Named by key, since an inspection outlives a change of the language.
  text: QualityIssueText
  // Where to look, for what is wrong at one place of the outline.
  faultId?: string
  // The one that was checked, which can be another than is shown.
  masterId?: string | null
}

export interface QualitySummary {
  glyphCount: number
  blockingCount: number
  warningCount: number
  infoCount: number
  deletedCount: number | null
  hasBlockingIssues: boolean
}

export interface QualityReport {
  glyphIds: string[]
  issues: QualityIssue[]
  // What these glyphs have that a font can have as a habit.
  habitKinds: OutlineFaultKind[]
  summary: QualitySummary
}

// All that is kept of a glyph, whose outlines may be let go again.
export interface GlyphInspection {
  glyphId: string
  glyphLabel: string
  layerId: string
  masterId: string | null
  issues: QualityIssue[]
  faults: OutlineFault[]
  openPathIds: string[]
  componentIds: string[]
  hasOutlines: boolean
}

const DEFAULT_UNITS_PER_EM = 1000

const isFiniteNumber = (value: number) => Number.isFinite(value)

const round = (value: number) => Math.round(value)

const EMPTY_LAYER: GlyphLayerData = {
  id: '',
  name: '',
  paths: [],
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { lsb: 0, rsb: 0, width: 0 },
}

const getActiveLayer = (glyph: GlyphData): GlyphLayerData =>
  getGlyphLayer(glyph, glyph.activeLayerId) ?? EMPTY_LAYER

interface ScopeInput {
  fontData: FontData | null | undefined
  scope: QualityScope
  selectedGlyphId?: string | null
  selectedGlyphIds?: string[]
  dirtyGlyphIds?: string[]
}

export const listScopeGlyphIds = ({
  fontData,
  scope,
  selectedGlyphId = null,
  selectedGlyphIds = [],
  dirtyGlyphIds = [],
}: ScopeInput) => {
  if (!fontData) return []
  if (scope === 'font') return Object.keys(fontData.glyphs)
  const ids =
    scope === 'selected'
      ? selectedGlyphIds
      : scope === 'changed'
        ? dirtyGlyphIds
        : [selectedGlyphId ?? '']
  return ids.filter((id) => fontData.glyphs[id])
}

// A name like uni571D says nothing to who looks for the character.
const getGlyphLabel = (glyph: GlyphData) => {
  const character = getGlyphCharacter(glyph)
  return character && /^[\p{L}\p{N}\p{P}\p{S}]$/u.test(character)
    ? character
    : glyph.name
}

const makeIssue = (
  glyph: { id: string; label: string },
  input: {
    key: string
    severity: QualityIssueSeverity
    group: QualityIssueGroup
    text: QualityIssueText
    faultId?: string
  }
): QualityIssue => ({
  id: `${glyph.id}:${input.key}`,
  severity: input.severity,
  group: input.group,
  glyphId: glyph.id,
  glyphLabel: glyph.label,
  text: input.text,
  ...(input.faultId === undefined ? {} : { faultId: input.faultId }),
})

export const getGlyphBounds = (glyph: Pick<GlyphLayerData, 'paths'>) => {
  const nodes = glyph.paths.flatMap((path) => path.nodes)
  if (nodes.length === 0) {
    return null
  }

  return {
    xMin: Math.min(...nodes.map((node) => node.x)),
    xMax: Math.max(...nodes.map((node) => node.x)),
    yMin: Math.min(...nodes.map((node) => node.y)),
    yMax: Math.max(...nodes.map((node) => node.y)),
  }
}

const FAULT_RULES: Array<{
  kind: OutlineFaultKind
  isBlocking?: boolean
  key: string
  textKey: string
}> = [
  {
    kind: 'scrap',
    isBlocking: true,
    key: 'empty-contour',
    textKey: 'emptyContour',
  },
  {
    kind: 'scrap',
    isBlocking: false,
    key: 'tiny-contour',
    textKey: 'tinyContour',
  },
  {
    kind: 'doubledPoint',
    key: 'duplicate-points',
    textKey: 'duplicatePoints',
  },
  {
    kind: 'doubledContour',
    key: 'doubled-contour',
    textKey: 'doubledContour',
  },
  {
    kind: 'covered',
    key: 'nested-contour-direction',
    textKey: 'nestedContour',
  },
  {
    kind: 'spike',
    key: 'spike',
    textKey: 'spike',
  },
  {
    kind: 'nearLevel',
    key: 'nearly-level',
    textKey: 'nearlyLevel',
  },
]

const buildFaultIssues = (
  glyph: { id: string; label: string },
  allFaults: OutlineFault[]
) => {
  const faults = allFaults.filter(({ elsewhere }) => !elsewhere)
  const turnedElsewhere = allFaults.flatMap(({ elsewhere, id }) =>
    elsewhere
      ? makeIssue(glyph, {
          key: `turned-elsewhere:${id}`,
          severity: 'warning',
          group: 'outline',
          text: {
            key: 'turnedElsewhere',
            values: { master: elsewhere.masterName },
          },
          faultId: id,
        })
      : []
  )
  const found = FAULT_RULES.flatMap(
    ({ kind, isBlocking = false, key, textKey }) => {
      const found = faults.filter(
        (fault) => fault.kind === kind && fault.isBlocking === isBlocking
      )
      return found.length > 0
        ? makeIssue(glyph, {
            key,
            severity: isBlocking ? 'blocking' : 'warning',
            group: 'outline',
            text: { key: textKey, values: { count: found.length } },
            faultId: found[0]!.id,
          })
        : []
    }
  )
  return [...found, ...turnedElsewhere]
}

export const inspectGlyph = (
  glyph: GlyphData,
  fontData: FontData
): GlyphInspection => {
  const issues: QualityIssue[] = []
  const labelled = { id: glyph.id, label: getGlyphLabel(glyph) }
  const unitsPerEm = fontData.unitsPerEm ?? DEFAULT_UNITS_PER_EM
  const activeLayer = getActiveLayer(glyph)
  const coordinateLimit = unitsPerEm * 1.4

  const invalidNodeCount = activeLayer.paths
    .flatMap((path) => path.nodes)
    .filter((node) => !isFiniteNumber(node.x) || !isFiniteNumber(node.y)).length
  if (invalidNodeCount > 0) {
    issues.push(
      makeIssue(labelled, {
        key: 'invalid-coordinates',
        severity: 'blocking',
        group: 'coordinates',
        text: {
          key: 'invalidCoordinates',
          values: { count: invalidNodeCount },
        },
      })
    )
  }

  if (
    activeLayer.metrics.width <= 0 &&
    (activeLayer.paths.length > 0 || activeLayer.componentRefs.length > 0)
  ) {
    issues.push(
      makeIssue(labelled, {
        key: 'zero-advance',
        severity: 'warning',
        group: 'metrics',
        text: {
          key: 'zeroAdvance',
          values: { width: round(activeLayer.metrics.width) },
        },
      })
    )
  }

  if (
    isHanGlyph(glyph) &&
    activeLayer.metrics.width > 0 &&
    Math.round(activeLayer.metrics.width) !== Math.round(unitsPerEm)
  ) {
    issues.push(
      makeIssue(labelled, {
        key: 'advance-width',
        severity: 'warning',
        group: 'metrics',
        text: {
          key: 'advanceWidth',
          values: { width: round(activeLayer.metrics.width), unitsPerEm },
        },
      })
    )
  }

  const bounds = getGlyphBounds({ paths: activeLayer.paths })
  if (bounds) {
    const roundedBounds = {
      xMin: round(bounds.xMin),
      xMax: round(bounds.xMax),
      yMin: round(bounds.yMin),
      yMax: round(bounds.yMax),
    }
    if (
      bounds.xMin < -coordinateLimit ||
      bounds.xMax > coordinateLimit ||
      bounds.yMin < -coordinateLimit ||
      bounds.yMax > coordinateLimit
    ) {
      issues.push(
        makeIssue(labelled, {
          key: 'coordinate-range',
          severity: 'warning',
          group: 'coordinates',
          text: { key: 'coordinateRange', values: roundedBounds },
        })
      )
    }

    if (bounds.xMin < 0 || bounds.xMax > activeLayer.metrics.width) {
      issues.push(
        makeIssue(labelled, {
          key: 'bbox-advance-overflow',
          severity: 'warning',
          group: 'metrics',
          text: {
            key: 'overWidth',
            values: {
              ...roundedBounds,
              width: round(activeLayer.metrics.width),
            },
          },
        })
      )
    }

    if (bounds.yMin < -unitsPerEm * 0.25 || bounds.yMax > unitsPerEm) {
      issues.push(
        makeIssue(labelled, {
          key: 'bbox-em-overflow',
          severity: 'warning',
          group: 'coordinates',
          text: { key: 'overHeight', values: roundedBounds },
        })
      )
    }
  }

  if (
    glyph.export !== false &&
    activeLayer.paths.length === 0 &&
    activeLayer.componentRefs.length === 0 &&
    !getPrimaryGlyphUnicode(glyph)
  ) {
    issues.push(
      makeIssue(labelled, {
        key: 'empty-export-glyph',
        severity: 'info',
        group: 'export',
        text: { key: 'emptyExport' },
      })
    )
  }

  return {
    glyphId: glyph.id,
    glyphLabel: labelled.label,
    layerId: activeLayer.id,
    masterId:
      (activeLayer.type ?? 'master') === 'master'
        ? (activeLayer.associatedMasterId ?? activeLayer.id)
        : null,
    issues,
    faults: listGlyphFaults(fontData, glyph),
    openPathIds: activeLayer.paths.flatMap((path) =>
      path.closed || isMeantOpen(glyph.name, path) ? [] : [path.id]
    ),
    componentIds: activeLayer.componentRefs.map(({ glyphId }) => glyphId),
    hasOutlines: activeLayer.paths.length > 0,
  }
}

const listChosenIssues = (
  { glyphId, glyphLabel, faults: allFaults, openPathIds }: GlyphInspection,
  dismissed: GlyphDismissals | undefined,
  quietKinds: OutlineFaultKind[]
) => {
  if (allFaults.length === 0 && openPathIds.length === 0) return []
  const glyph = { id: glyphId, label: glyphLabel }
  const faults = withoutHabits(
    withoutDismissedFaults(allFaults, dismissed),
    quietKinds
  )
  const isOpen = ({ pathId }: OutlineFault) => openPathIds.includes(pathId)
  const issues = buildFaultIssues(
    glyph,
    faults.filter((fault) => !isOpen(fault))
  )
  return openPathIds.length > 0
    ? [
        makeIssue(glyph, {
          key: 'open-path',
          severity: 'blocking',
          group: 'outline',
          text: { key: 'openPath', values: { count: openPathIds.length } },
          faultId: faults.find(isOpen)?.id,
        }),
        ...issues,
      ]
    : issues
}

// Whether following the components of a glyph ever comes back around.
const createCycleFinder = (listComponentIds: (id: string) => string[]) => {
  const known = new Map<string, boolean>()
  const isCyclic = (id: string): boolean => {
    const before = known.get(id)
    if (before !== undefined) return before
    // Coming back here before it is settled is the cycle.
    known.set(id, true)
    const found = listComponentIds(id).filter(isCyclic).length > 0
    known.set(id, found)
    return found
  }
  return isCyclic
}

const listComponentIssues = (
  { glyphId, glyphLabel, componentIds }: GlyphInspection,
  { glyphs }: FontData,
  isCyclic: (id: string) => boolean
) => {
  if (componentIds.length === 0) return []
  const glyph = { id: glyphId, label: glyphLabel }
  const missingCount = componentIds.filter((id) => !glyphs[id]).length
  return [
    ...(missingCount > 0
      ? [
          makeIssue(glyph, {
            key: 'missing-components',
            severity: 'blocking',
            group: 'component',
            text: { key: 'missingComponents', values: { count: missingCount } },
          }),
        ]
      : []),
    ...(isCyclic(glyphId)
      ? [
          makeIssue(glyph, {
            key: 'component-cycle',
            severity: 'blocking',
            group: 'component',
            text: { key: 'componentCycle' },
          }),
        ]
      : []),
  ]
}

export const summarizeQualityIssues = (
  glyphCount: number,
  issues: QualityIssue[],
  deletedCount: number | null
): QualitySummary => {
  const blockingCount = issues.filter(
    (issue) => issue.severity === 'blocking'
  ).length
  const warningCount = issues.filter(
    (issue) => issue.severity === 'warning'
  ).length
  const infoCount = issues.filter((issue) => issue.severity === 'info').length

  return {
    glyphCount,
    blockingCount,
    warningCount,
    infoCount,
    deletedCount,
    hasBlockingIssues: blockingCount > 0,
  }
}

export const listHabitKinds = ({ faults }: GlyphInspection) =>
  HABIT_KINDS.filter((kind) =>
    faults.some((fault) => fault.kind === kind && canBeHabit(fault))
  )

export const buildQualityReport = ({
  fontData,
  inspections,
  deletedCount = null,
  dismissals = {},
  quietKinds = [],
}: {
  fontData: FontData | null | undefined
  inspections: GlyphInspection[]
  deletedCount?: number | null
  dismissals?: QualityDismissals
  quietKinds?: OutlineFaultKind[]
}): QualityReport => {
  const byId = new Map(inspections.map((found) => [found.glyphId, found]))
  const isCyclic = createCycleFinder((id) => {
    const glyph = fontData?.glyphs[id]
    return (
      byId.get(id)?.componentIds ??
      (glyph ? getGlyphComponentGlyphIds(glyph) : [])
    )
  })
  const issues = fontData
    ? inspections.flatMap((found) =>
        [
          ...listChosenIssues(found, dismissals[found.glyphId], quietKinds),
          ...found.issues,
          ...listComponentIssues(found, fontData, isCyclic),
        ].map((issue) => ({ ...issue, masterId: found.masterId }))
      )
    : []
  const habitKinds = new Set(inspections.flatMap(listHabitKinds))

  return {
    glyphIds: inspections.map(({ glyphId }) => glyphId),
    issues,
    habitKinds: HABIT_KINDS.filter((kind) => habitKinds.has(kind)),
    summary: summarizeQualityIssues(inspections.length, issues, deletedCount),
  }
}
