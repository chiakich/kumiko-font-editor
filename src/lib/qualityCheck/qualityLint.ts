import type { FontData, GlyphData, GlyphLayerData } from '@/domain'
// Leaf modules rather than the src/store barrel: see the note in ufoFormat.
import { getGlyphLayer } from '@/domain/glyphLayer'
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
  glyphs: GlyphData[]
  issues: QualityIssue[]
  // What these glyphs have that a font can have as a habit.
  habitKinds: OutlineFaultKind[]
  summary: QualitySummary
}

export interface BuildQualityReportInput {
  fontData: FontData | null | undefined
  scope: QualityScope
  selectedGlyphId?: string | null
  selectedGlyphIds?: string[]
  dirtyGlyphIds: string[]
  deletedGlyphIds: string[]
  dismissals?: QualityDismissals
  quietKinds?: OutlineFaultKind[]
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

const hasLoadedQualityLayer = (glyph: GlyphData) =>
  Boolean(getGlyphLayer(glyph, glyph.activeLayerId))

export const getQualityScopeGlyphs = ({
  fontData,
  scope,
  selectedGlyphId = null,
  selectedGlyphIds = [],
  dirtyGlyphIds,
}: Omit<BuildQualityReportInput, 'deletedGlyphIds'>) => {
  if (!fontData) {
    return []
  }

  if (scope === 'selected') {
    return selectedGlyphIds
      .map((glyphId) => fontData.glyphs[glyphId])
      .filter(
        (glyph): glyph is GlyphData =>
          Boolean(glyph) && hasLoadedQualityLayer(glyph)
      )
  }

  if (scope === 'current') {
    return selectedGlyphId &&
      fontData.glyphs[selectedGlyphId] &&
      hasLoadedQualityLayer(fontData.glyphs[selectedGlyphId])
      ? [fontData.glyphs[selectedGlyphId]]
      : []
  }

  if (scope === 'changed') {
    return dirtyGlyphIds
      .map((glyphId) => fontData.glyphs[glyphId])
      .filter(
        (glyph): glyph is GlyphData =>
          Boolean(glyph) && hasLoadedQualityLayer(glyph)
      )
  }

  return Object.values(fontData.glyphs).filter(hasLoadedQualityLayer)
}

const makeIssue = (
  glyph: GlyphData,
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

const buildFaultIssues = (glyph: GlyphData, allFaults: OutlineFault[]) => {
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

const hasComponentCycle = (
  fontData: FontData,
  glyphId: string,
  stack: string[] = []
): boolean => {
  if (stack.includes(glyphId)) {
    return true
  }

  const glyph = fontData.glyphs[glyphId]
  if (!glyph) {
    return false
  }

  const activeLayer = getActiveLayer(glyph)
  const nextStack = [...stack, glyphId]
  return activeLayer.componentRefs.some((componentRef) =>
    hasComponentCycle(fontData, componentRef.glyphId, nextStack)
  )
}

const buildGlyphIssues = (
  glyph: GlyphData,
  fontData: FontData,
  unitsPerEm: number,
  dismissed: GlyphDismissals | undefined,
  quietKinds: OutlineFaultKind[]
) => {
  const issues: QualityIssue[] = []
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

  const faults = withoutHabits(
    withoutDismissedFaults(listGlyphFaults(fontData, glyph), dismissed),
    quietKinds
  )
  const openPathIds = new Set(
    activeLayer.paths.flatMap(({ id, closed }) => (closed ? [] : [id]))
  )
  if (openPathIds.size > 0) {
    issues.push(
      makeIssue(glyph, {
        key: 'open-path',
        severity: 'blocking',
        group: '路徑',
        message: `${openPathIds.size} 條開放路徑`,
        faultId: faults.find(({ pathId }) => openPathIds.has(pathId))?.id,
      })
    )
  }
  issues.push(
    ...buildFaultIssues(
      glyph,
      faults.filter(({ pathId }) => !openPathIds.has(pathId))
    )
  )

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

  const missingComponents = activeLayer.componentRefs.filter(
    (componentRef) => !fontData.glyphs[componentRef.glyphId]
  )
  if (missingComponents.length > 0) {
    issues.push(
      makeIssue(glyph, {
        key: 'missing-components',
        severity: 'blocking',
        group: 'Component',
        message: `${missingComponents.length} 個 component 找不到來源 glyph`,
      })
    )
  }

  if (hasComponentCycle(fontData, glyph.id)) {
    issues.push(
      makeIssue(glyph, {
        key: 'component-cycle',
        severity: 'blocking',
        group: 'Component',
        message: 'component reference 形成循環',
      })
    )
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

  return issues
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

export const buildQualityReport = ({
  fontData,
  scope,
  selectedGlyphId = null,
  selectedGlyphIds = [],
  dirtyGlyphIds,
  deletedGlyphIds,
  dismissals = {},
  quietKinds = [],
}: BuildQualityReportInput): QualityReport => {
  const glyphs = getQualityScopeGlyphs({
    fontData,
    scope,
    selectedGlyphId,
    selectedGlyphIds,
    dirtyGlyphIds,
  })
  const unitsPerEm = fontData?.unitsPerEm ?? DEFAULT_UNITS_PER_EM
  const issues = fontData
    ? glyphs.flatMap((glyph) =>
        buildGlyphIssues(
          glyph,
          fontData,
          unitsPerEm,
          dismissals[glyph.id],
          quietKinds
        )
      )
    : []

  const habitKinds = HABIT_KINDS.filter((kind) =>
    glyphs.some((glyph) =>
      listGlyphFaults(fontData, glyph).some(
        (fault) => fault.kind === kind && canBeHabit(fault)
      )
    )
  )

  return {
    glyphs,
    issues,
    habitKinds,
    summary: summarizeQualityIssues(
      glyphs.length,
      issues,
      scope === 'changed' ? deletedGlyphIds.length : null
    ),
  }
}
