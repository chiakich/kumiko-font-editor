import { toaster } from '@/components/ui/toaster'
import type { FontData } from '@/domain'
import type { RenamedAxes } from '@/font/renameAxes'
import i18n from '@/i18n'
import { listKumikoGlyphExportScanForProject } from '@/lib/project/kumikoProjectPersistence'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import { useStore } from '@/store'

// Brace and bracket layers name their axes, in glyphs that are not loaded too.
const loadGlyphsNamingAxes = async (projectId: string) => {
  const { specialLayers } = await listKumikoGlyphExportScanForProject(projectId)
  const glyphIds = new Set(specialLayers.map(({ glyphId }) => glyphId))
  const loaded = await loadProjectGlyphGeometryClosure(projectId, [...glyphIds])
  return loaded.filter(({ id }) => glyphIds.has(id))
}

export const saveFontSettings = async (
  update: Partial<FontData>,
  renamedAxes: RenamedAxes
) => {
  const { projectId, updateFontSettings } = useStore.getState()
  if (!projectId || Object.keys(renamedAxes).length === 0) {
    updateFontSettings(update)
    return true
  }
  try {
    const glyphs = await loadGlyphsNamingAxes(projectId)
    const state = useStore.getState()
    if (state.projectId !== projectId) return false
    state.hydrateGlyphGeometry(glyphs, { geometryOnly: true })
    updateFontSettings(update, renamedAxes)
    return true
  } catch (error) {
    toaster.create({
      title: i18n.t('projectControl.renameAxisFailed'),
      description: error instanceof Error ? error.message : String(error),
      type: 'error',
      duration: 6000,
      closable: true,
    })
    return false
  }
}
