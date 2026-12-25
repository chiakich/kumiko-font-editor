import {
  keepCopy,
  showCopy,
  useUnfinishedStore,
} from '@/features/common/unfinished/unfinishedStore'
import { getGlyphMasterLayerForSource } from '@/font/designspaceLocation'
import { isCopy, masterIdOf } from '@/lib/components/unfinishedLayers'
import { planMasterBeginning, shapeOf } from '@/lib/glyph/beginningMaster'
import { useStore, type GlobalState } from '@/store'

export const beginMaster = (glyphId: string, masterId: string) => {
  const { fontData, projectId, ...store } = useStore.getState()
  const glyph = fontData?.glyphs[glyphId]
  if (!glyph) return
  if (!getGlyphMasterLayerForSource(glyph, masterId)) {
    const { kind, layer } = planMasterBeginning(glyph, fontData, masterId)
    store.createGlyphMasterLayer(glyphId, masterId)
    // Other glyphs that it is made of have masters of their own.
    if (projectId && kind === 'copy' && layer.paths.length > 0) {
      const copy = { of: masterIdOf(layer), shapes: [shapeOf(layer)] }
      keepCopy(projectId, glyphId, masterId, copy)
    }
  }
  store.setActiveMasterId(masterId)
}

// More than anyone takes back.
const MAX_SHAPES = 300

// What follows from work on another master does not draw the copy.
export const followCopies = (
  { projectId, fontData, masterEdit }: GlobalState,
  previous: GlobalState
) => {
  if (!projectId || !masterEdit || masterEdit === previous.masterEdit) return
  const { glyphId, layers, hasOwnParts } = masterEdit
  const unfinished = useUnfinishedStore.getState()
  const { copies } = unfinished.glyphs[glyphId] ?? {}
  if (!copies || hasOwnParts || unfinished.projectId !== projectId) return
  for (const { id, after } of layers) {
    const before = previous.fontData?.glyphs[glyphId]?.layers?.[id]
    const layer = fontData?.glyphs[glyphId]?.layers?.[id]
    if (
      !before ||
      layer?.paths !== after ||
      before.paths === after ||
      !isCopy(before, copies)
    ) {
      continue
    }
    const { of, shapes } = copies[id]!
    const known = [...new Set([...shapes, shapeOf(layer)])]
    // The edit is judged after a pause, which also saves this.
    showCopy(projectId, glyphId, id, { of, shapes: known.slice(-MAX_SHAPES) })
  }
}
