import { useEffect, useMemo, useState } from 'react'
import type { PartBatchSource } from '@/features/editor/leftPanel/hooks/usePartForms'
import {
  donorLayerOf,
  frameOf,
  loadGlyphs,
} from '@/features/editor/leftPanel/utils/partGlyphs'
import type { PathData } from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import {
  planPartCopy,
  type PartCopyPlan,
} from '@/lib/components/partReplacement'
import { getGlyphCharacter } from '@/lib/glyph/glyphRelations'
import { mayMissShapes } from '@/lib/glyph/undrawnShapes'
import { useStore } from '@/store'

const GLYPHS_PER_STEP = 200

export interface PartBatchItem extends PartCopyPlan {
  glyphId: string
  layerId: string
  paths: PathData[]
  label: string
}

const planItems = async (
  source: PartBatchSource,
  onProgress: (items: PartBatchItem[]) => void,
  isCancelled: () => boolean
) => {
  const { projectId, fontData } = useStore.getState()
  if (!projectId || !fontData) {
    return
  }
  const part = {
    paths: source.paths,
    slot: source.slot,
    frame: frameOf(fontData, source.advanceWidth),
  }
  const items: PartBatchItem[] = []
  for (
    let start = 0;
    start < source.targets.length && !isCancelled();
    start += GLYPHS_PER_STEP
  ) {
    const targets = source.targets.slice(start, start + GLYPHS_PER_STEP)
    const glyphs = await loadGlyphs(
      projectId,
      targets.map((target) => target.glyphId)
    )
    targets.forEach((target, index) => {
      const glyph = glyphs[index]
      const layer = donorLayerOf(glyph, source.layerId, fontData)
      if (!glyph || !layer || layer.componentRefs.length > 0) {
        return
      }
      if (mayMissShapes(layer)) return
      const frame = frameOf(fontData, layer.metrics.width)
      const plan = planPartCopy(part, {
        paths: layer.paths,
        slot: target.slot,
        frame,
      })
      if (plan) {
        items.push({
          ...plan,
          glyphId: glyph.id,
          layerId: layer.id,
          paths: layer.paths,
          label: getGlyphCharacter(glyph) ?? glyph.name,
        })
      }
    })
    if (!isCancelled()) {
      onProgress([...items])
    }
    await new Promise((resolve) => setTimeout(resolve))
  }
}

export type PartBatchView = 'missing' | 'existing' | 'check'

// A cut that caught or missed a stroke removes a different number of outlines,
// so those are kept apart from what can be replaced without a closer look.
const groupItems = (items: PartBatchItem[]) => {
  const counts = new Map<number, number>()
  for (const { removed } of items) {
    if (removed.length > 0) {
      counts.set(removed.length, (counts.get(removed.length) ?? 0) + 1)
    }
  }
  const [usualCount] =
    [...counts].sort((left, right) => right[1] - left[1])[0] ?? []
  const groups: Record<PartBatchView, PartBatchItem[]> = {
    missing: [],
    existing: [],
    check: [],
  }
  for (const item of items) {
    const count = item.removed.length
    if (item.isUnchanged) {
      continue
    }
    if (!item.isClear || (count > 0 && count !== usualCount)) {
      groups.check.push(item)
    } else {
      groups[count === 0 ? 'missing' : 'existing'].push(item)
    }
  }
  return { groups, usualCount }
}

const applyItems = async (items: PartBatchItem[]) => {
  const { projectId, hydrateGlyphGeometry } = useStore.getState()
  if (!projectId) {
    return []
  }
  const glyphs = await loadGlyphs(
    projectId,
    items.map((item) => item.glyphId)
  )
  if (useStore.getState().projectId !== projectId) {
    return []
  }
  hydrateGlyphGeometry(
    glyphs.filter((glyph) => glyph && isGlyphGeometryLoaded(glyph)),
    { geometryOnly: true }
  )
  return useStore.getState().replacePathsInGlyphs(
    items.map((item) => ({
      glyphId: item.glyphId,
      layerId: item.layerId,
      expectedPaths: item.paths,
      removedPathIds: item.removed.map((path) => path.id),
      paths: item.added,
    }))
  )
}

export function usePartBatch(source: PartBatchSource) {
  const [items, setItems] = useState<PartBatchItem[]>([])
  const [isPlanning, setIsPlanning] = useState(true)
  const [hasFailed, setHasFailed] = useState(false)
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set())

  useEffect(() => {
    let cancelled = false
    void planItems(source, setItems, () => cancelled)
      .catch((error) => {
        console.warn('Planning the component copies failed.', error)
        if (!cancelled) {
          setHasFailed(true)
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsPlanning(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [source])

  const { groups, usualCount } = useMemo(() => groupItems(items), [items])
  // Only filling a gap is safe enough to be chosen in advance, and only with a
  // part that has as many outlines as in the other glyphs.
  const preselected = useMemo(
    () => new Set(usualCount === source.paths.length ? groups.missing : []),
    [groups, source, usualCount]
  )
  const isSelected = (item: PartBatchItem) =>
    preselected.has(item) !== toggled.has(item.glyphId)
  const selected = items.filter(isSelected)

  return {
    groups,
    selected,
    isSelected,
    isPlanning,
    hasFailed,
    hasNoReference: !isPlanning && usualCount === undefined,
    isUnusualSource:
      usualCount !== undefined && usualCount !== source.paths.length,
    setSelected: (changed: PartBatchItem[], isOn: boolean) => {
      const next = new Set(toggled)
      for (const item of changed) {
        if (preselected.has(item) === isOn) {
          next.delete(item.glyphId)
        } else {
          next.add(item.glyphId)
        }
      }
      setToggled(next)
    },
    apply: () => applyItems(selected),
  }
}
