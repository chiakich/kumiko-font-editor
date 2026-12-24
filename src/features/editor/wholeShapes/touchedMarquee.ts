import { create } from 'zustand'
import { activeLayer, type GlyphData, type PathData } from '@/domain'
import type { PointerSelectionMode } from '@/features/editor/tools/PointerTool/selection'
import { readShownPaths } from '@/features/editor/wholeShapes/wholeSelection'
import type { Rect } from '@/lib/components/componentAssembly'
import { isWholeContour } from '@/lib/components/partResize'
import { pointSelectionKey } from '@/lib/glyph/glyphSelection'
import { listTouchedShapes } from '@/lib/glyph/touchedShapes'
import type { SceneModel } from '@/sceneView/SceneView'
import { useStore } from '@/store'

const listTouched = (
  paths: PathData[],
  rect: Rect,
  lockedPathIds?: ReadonlySet<string>
) =>
  listTouchedShapes(paths, rect)
    .flat()
    .filter(({ id }) => !lockedPathIds?.has(id))

const keysOf = ({ id, nodes }: PathData) =>
  nodes.map((node) => `${id}:${node.id}`)

// Null when the glyph is about to be shown anew.
export const selectTouched = (
  model: SceneModel,
  rect: Rect,
  initialSelection: ReadonlySet<string>,
  mode: PointerSelectionMode
): Set<string> | null => {
  const paths = readShownPaths(model)
  const refs = model.glyph?.pointRefs
  if (!paths || !refs) return null
  const pointKeys = new Map(
    refs.map(({ pathId, nodeId }, index) => [
      `${pathId}:${nodeId}`,
      pointSelectionKey(index),
    ])
  )
  const selected = new Set(
    [...pointKeys].flatMap(([key, point]) =>
      initialSelection.has(point) ? [key] : []
    )
  )
  const selection = new Set(mode === 'replace' ? [] : initialSelection)
  for (const path of listTouched(paths, rect, model.lockedPathIds)) {
    const isTakenOut = mode === 'toggle' && isWholeContour(path, selected)
    for (const key of keysOf(path)) {
      const point = pointKeys.get(key)!
      if (isTakenOut) selection.delete(point)
      else selection.add(point)
    }
  }
  return selection
}

interface MarqueeOffer {
  // It holds until anything else is selected or changed.
  selectedNodeIds: string[] | null
  paths: PathData[] | null
  nodeIds: string[]
}

const NO_OFFER: MarqueeOffer = {
  selectedNodeIds: null,
  paths: null,
  nodeIds: [],
}
const useMarqueeOffer = create<MarqueeOffer>(() => NO_OFFER)

export const clearMarqueeOffer = () => {
  if (useMarqueeOffer.getState() !== NO_OFFER) {
    useMarqueeOffer.setState(NO_OFFER, true)
  }
}

// After a marquee that caught a few points, or passed between them.
export const offerTouched = (model: SceneModel, rect: Rect) => {
  const paths = readShownPaths(model)
  if (!paths) return
  const { selectedNodeIds } = useStore.getState()
  const selected = new Set(selectedNodeIds)
  const touched = listTouched(paths, rect, model.lockedPathIds)
  if (touched.every((path) => isWholeContour(path, selected))) return
  useMarqueeOffer.setState({
    selectedNodeIds,
    paths,
    nodeIds: [...new Set([...selectedNodeIds, ...touched.flatMap(keysOf)])],
  })
}

export const useCanTakeTouched = (glyph: GlyphData | null) => {
  const offer = useMarqueeOffer()
  const selectedNodeIds = useStore((state) => state.selectedNodeIds)
  return (
    glyph !== null &&
    offer.selectedNodeIds === selectedNodeIds &&
    offer.paths === activeLayer(glyph).paths
  )
}

export const takeTouched = () =>
  useStore.getState().setSelectedNodeIds(useMarqueeOffer.getState().nodeIds)
