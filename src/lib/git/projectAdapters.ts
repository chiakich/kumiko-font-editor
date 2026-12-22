import { createUfoFormatAdapter } from '@/lib/fontFormats/formatAdapter/ufoFormatAdapter'
import { isUfoBackgroundLayer } from '@/lib/fontFormats/ufoFontData'
import {
  listProjectUfoSources,
  type KumikoProjectUfoSource,
} from '@/lib/github/sync/kumikoUfoSync'
import { resolveDesignspacePath } from '@/lib/github/sync/ufoExportSources'
import { loadKumikoProjectRecord } from '@/lib/project/kumikoProjectPersistence'
import type { KumikoProjectRecord } from '@/lib/project/kumikoProjectTypes'
import type { FormatAdapter } from '@/lib/fontFormats/formatAdapter/types'

export const listProjectedLayers = (
  source: Pick<KumikoProjectUfoSource, 'defaultLayerId' | 'layers'>
) => {
  const defaultLayer =
    source.layers.find((layer) => layer.layerId === source.defaultLayerId) ??
    source.layers[0]
  return defaultLayer
    ? source.layers.filter(
        (layer) =>
          layer.glyphDir === defaultLayer.glyphDir ||
          isUfoBackgroundLayer(layer, defaultLayer)
      )
    : []
}

// One adapter per UFO the project writes, so path questions are answered
// against the project's real layout rather than a guessed one.
export const buildProjectAdapters = async (
  projectId: string,
  loadedProject?: KumikoProjectRecord
): Promise<FormatAdapter[]> => {
  const project = loadedProject ?? (await loadKumikoProjectRecord(projectId))
  if (!project) {
    return []
  }
  const designspacePath = resolveDesignspacePath(project)
  return listProjectUfoSources(project).map((source) =>
    createUfoFormatAdapter({
      relativePath: source.relativePath,
      glyphDir:
        source.layers.find((layer) => layer.layerId === source.defaultLayerId)
          ?.glyphDir ?? 'glyphs',
      // A layer Kumiko cannot represent is not its to change: a glyph removed
      // from one must not read as the glyph being gone.
      layerGlyphDirs: listProjectedLayers(source).map(
        (layer) => layer.glyphDir
      ),
      designspacePath,
      contents: source.contents,
      backgroundContents: source.backgroundContents,
    })
  )
}

// True only for paths this project's own records account for, so a deletion
// always rests on evidence the file was ours. Note this is deliberately not
// `entityOwning(path) !== null`: that resolves remote-only paths on purpose so a
// report can attribute them, and reading it as permission to delete is what made
// a sync drop another contributor's glyphs — their .glif sits in our glyph
// directory and looks exactly like one of ours.
export const buildRemovalPolicy = async (projectId: string) => {
  const adapters = await buildProjectAdapters(projectId)
  return (path: string) =>
    adapters.some((adapter) => adapter.canRemovePath(path))
}
