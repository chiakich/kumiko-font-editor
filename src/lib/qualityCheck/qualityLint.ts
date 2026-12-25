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
import { isHanGlyph } from '@/lib/qualityCheck/hanClassification'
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

export interface QualityIssue {
  id: string
  severity: QualityIssueSeverity
  group: string
  glyphId: string
  glyphName: string
  message: string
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
  glyphName: string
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

const makeIssue = (
  glyph: { id: string; name: string },
  input: {
    key: string
    severity: QualityIssueSeverity
    group: string
    message: string
    faultId?: string
  }
): QualityIssue => ({
  id: `${glyph.id}:${input.key}`,
  severity: input.severity,
  group: input.group,
  glyphId: glyph.id,
  glyphName: glyph.name,
  message: input.message,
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
  describe: (count: number) => string
}> = [
  {
    kind: 'scrap',
    isBlocking: true,
    key: 'empty-contour',
    describe: (count) => `${count} 條路徑節點不足`,
  },
  {
    kind: 'scrap',
    isBlocking: false,
    key: 'tiny-contour',
    describe: (count) => `${count} 個極小輪廓，可能是碎片`,
  },
  {
    kind: 'doubledPoint',
    key: 'duplicate-points',
    describe: (count) => `${count} 組相鄰重複點`,
  },
  {
    kind: 'doubledContour',
    key: 'doubled-contour',
    describe: (count) => `${count} 個輪廓在同一位置重複`,
  },
  {
    kind: 'covered',
    key: 'nested-contour-direction',
    describe: (count) => `${count} 個輪廓被外圈蓋住，方向相同所以沒有挖空`,
  },
  {
    kind: 'spike',
    key: 'spike',
    describe: (count) => `${count} 處線條原路折返`,
  },
  {
    kind: 'nearLevel',
    key: 'nearly-level',
    describe: (count) => `${count} 條邊差 1 單位沒有水平或垂直`,
  },
]

const buildFaultIssues = (
  glyph: { id: string; name: string },
  allFaults: OutlineFault[]
) => {
  const faults = allFaults.filter(({ elsewhere }) => !elsewhere)
  const turnedElsewhere = allFaults.flatMap(({ elsewhere, id }) =>
    elsewhere
      ? makeIssue(glyph, {
          key: `turned-elsewhere:${id}`,
          severity: 'warning',
          group: '路徑',
          message: `主板「${elsewhere.masterName}」有個輪廓方向相反，沒有挖空`,
          faultId: id,
        })
      : []
  )
  const found = FAULT_RULES.flatMap(
    ({ kind, isBlocking = false, key, describe }) => {
      const found = faults.filter(
        (fault) => fault.kind === kind && fault.isBlocking === isBlocking
      )
      return found.length > 0
        ? makeIssue(glyph, {
            key,
            severity: isBlocking ? 'blocking' : 'warning',
            group: '路徑',
            message: describe(found.length),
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
  const unitsPerEm = fontData.unitsPerEm ?? DEFAULT_UNITS_PER_EM
  const activeLayer = getActiveLayer(glyph)
  const coordinateLimit = unitsPerEm * 1.4

  const invalidNodeCount = activeLayer.paths
    .flatMap((path) => path.nodes)
    .filter((node) => !isFiniteNumber(node.x) || !isFiniteNumber(node.y)).length
  if (invalidNodeCount > 0) {
    issues.push(
      makeIssue(glyph, {
        key: 'invalid-coordinates',
        severity: 'blocking',
        group: '座標',
        message: `${invalidNodeCount} 個節點座標不是有效數字`,
      })
    )
  }

  if (
    activeLayer.metrics.width <= 0 &&
    (activeLayer.paths.length > 0 || activeLayer.componentRefs.length > 0)
  ) {
    issues.push(
      makeIssue(glyph, {
        key: 'zero-advance',
        severity: 'warning',
        group: '度量',
        message: `有輪廓但 advance width 為 ${round(activeLayer.metrics.width)}`,
      })
    )
  }

  if (
    isHanGlyph(glyph) &&
    activeLayer.metrics.width > 0 &&
    Math.round(activeLayer.metrics.width) !== Math.round(unitsPerEm)
  ) {
    issues.push(
      makeIssue(glyph, {
        key: 'advance-width',
        severity: 'warning',
        group: '度量',
        message: `漢字 advance width ${round(activeLayer.metrics.width)} 不是全形（UPM ${unitsPerEm}）`,
      })
    )
  }

  const bounds = getGlyphBounds({ paths: activeLayer.paths })
  if (bounds) {
    if (
      bounds.xMin < -coordinateLimit ||
      bounds.xMax > coordinateLimit ||
      bounds.yMin < -coordinateLimit ||
      bounds.yMax > coordinateLimit
    ) {
      issues.push(
        makeIssue(glyph, {
          key: 'coordinate-range',
          severity: 'warning',
          group: '座標',
          message: `bbox ${round(bounds.xMin)}, ${round(bounds.yMin)} / ${round(bounds.xMax)}, ${round(bounds.yMax)}`,
        })
      )
    }

    if (bounds.xMin < 0 || bounds.xMax > activeLayer.metrics.width) {
      issues.push(
        makeIssue(glyph, {
          key: 'bbox-advance-overflow',
          severity: 'warning',
          group: '度量',
          message: `bbox 超出 advance：x ${round(bounds.xMin)} 到 ${round(bounds.xMax)}，advance ${round(activeLayer.metrics.width)}`,
        })
      )
    }

    if (bounds.yMin < -unitsPerEm * 0.25 || bounds.yMax > unitsPerEm) {
      issues.push(
        makeIssue(glyph, {
          key: 'bbox-em-overflow',
          severity: 'warning',
          group: '座標',
          message: `垂直 bbox 超出 em 參考：y ${round(bounds.yMin)} 到 ${round(bounds.yMax)}`,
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
      makeIssue(glyph, {
        key: 'empty-export-glyph',
        severity: 'info',
        group: 'Export',
        message: '空 glyph 仍會被匯出，且沒有 unicode',
      })
    )
  }

  return {
    glyphId: glyph.id,
    glyphName: glyph.name,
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
  { glyphId, glyphName, faults: allFaults, openPathIds }: GlyphInspection,
  dismissed: GlyphDismissals | undefined,
  quietKinds: OutlineFaultKind[]
) => {
  if (allFaults.length === 0 && openPathIds.length === 0) return []
  const glyph = { id: glyphId, name: glyphName }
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
          group: '路徑',
          message: `${openPathIds.length} 條開放路徑`,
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
  { glyphId, glyphName, componentIds }: GlyphInspection,
  { glyphs }: FontData,
  isCyclic: (id: string) => boolean
) => {
  if (componentIds.length === 0) return []
  const glyph = { id: glyphId, name: glyphName }
  const missingCount = componentIds.filter((id) => !glyphs[id]).length
  return [
    ...(missingCount > 0
      ? [
          makeIssue(glyph, {
            key: 'missing-components',
            severity: 'blocking',
            group: 'Component',
            message: `${missingCount} 個 component 找不到來源 glyph`,
          }),
        ]
      : []),
    ...(isCyclic(glyphId)
      ? [
          makeIssue(glyph, {
            key: 'component-cycle',
            severity: 'blocking',
            group: 'Component',
            message: 'component reference 形成循環',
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
