import { toaster } from '@/components/ui/toaster'
import type { FontData } from '@/domain'
import type { RenamedAxes } from '@/font/renameAxes'
import { isLayerOfMaster } from '@/lib/glyph/masterLayers'
import i18n from '@/i18n'
import { kumikoGlyphRecordToGlyphData } from '@/lib/project/kumikoFontDataAdapter'
import { filterKumikoGlyphRecords } from '@/lib/project/kumikoProjectPersistence'
import { useStore } from '@/store'

// Layers name axes and masters, in glyphs that are not loaded too.
const loadAffectedGlyphs = async (
  projectId: string,
  isRenamingAxes: boolean,
  removedMasterIds: string[]
) => {
  const records = await filterKumikoGlyphRecords(projectId, ({ layers }) =>
    Object.values(layers).some(
      (layer) =>
        (isRenamingAxes && (layer.braceLocation || layer.bracketAxisRules)) ||
        removedMasterIds.some((id) => isLayerOfMaster(layer, id))
    )
  )
  return records.map(kumikoGlyphRecordToGlyphData)
}

export const saveFontSettings = async (
  update: Partial<FontData>,
  renamedAxes: RenamedAxes
) => {
  const { fontData, projectId, updateFontSettings } = useStore.getState()
  const { sources } = update
  const removedMasterIds = sources
    ? Object.keys(fontData?.sources ?? {}).filter((id) => !sources[id])
    : []
  const isRenamingAxes = Object.keys(renamedAxes).length > 0
  if (!projectId || (!isRenamingAxes && removedMasterIds.length === 0)) {
    updateFontSettings(update)
    return true
  }
  try {
    const glyphs = await loadAffectedGlyphs(
      projectId,
      isRenamingAxes,
      removedMasterIds
    )
    const state = useStore.getState()
    if (state.projectId !== projectId) return false
    state.hydrateGlyphGeometry(glyphs, { geometryOnly: true })
    updateFontSettings(update, renamedAxes)
    return true
  } catch (error) {
    toaster.create({
      title: i18n.t('projectControl.settingsNotSaved'),
      description: error instanceof Error ? error.message : String(error),
      type: 'error',
      duration: 6000,
      closable: true,
    })
    return false
  }
}
