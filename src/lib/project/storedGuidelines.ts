import type { FontSource } from '@/domain'
import { findMasterOfUfo, linkOpenedUfo } from '@/font/fontGuidelines'
import { listSourcesWithKerning } from '@/font/layerSources'
import { getGlyphsMasterId } from '@/lib/fontFormats/glyphsDocument'
import { readGlyphsMasterGuidelines } from '@/lib/fontFormats/glyphsImport'
import { readUfoFontGuidelines } from '@/lib/fontFormats/ufoGuidelines'
import type { KumikoProjectRecord } from '@/lib/project/kumikoProjectTypes'

type Raw = Record<string, unknown>

const linkOnlyUfo = (project: KumikoProjectRecord): KumikoProjectRecord => {
  const { designspace, ufos } = project.sourceData?.ufo ?? {}
  // Without a designspace only the first UFO is opened.
  const ufo = ufos?.[0]
  if (!project.sources || !ufo || designspace) return project
  const sources = linkOpenedUfo(project.sources, {
    ufoId: ufo.ufoId,
    relativePath: ufo.relativePath,
    styleName: ufo.fontinfoExtra?.styleName,
  })
  return sources === project.sources ? project : { ...project, sources }
}

// Older versions kept the guides of masters only in what is left of the
// imported files, so projects they stored need them read from there.
export const readStoredGuidelines = async (
  stored: KumikoProjectRecord,
  loadMetadata: () => Promise<Raw | null>
): Promise<KumikoProjectRecord> => {
  const project = linkOnlyUfo(stored)
  const missing = listSourcesWithKerning(project.sources ?? undefined).filter(
    ({ guidelines }) => !guidelines
  )
  if (missing.length === 0) return project

  const found: FontSource[] = []
  const add = (source: FontSource, read: Pick<FontSource, 'guidelines'>) => {
    if (read.guidelines) found.push({ ...source, ...read })
  }
  const ufos = project.sourceData?.ufo?.ufos ?? []
  for (const ufo of ufos) {
    const master = findMasterOfUfo(project.sources, ufo.ufoId)
    if (master && missing.includes(master)) {
      add(master, readUfoFontGuidelines(ufo.fontinfoExtra))
    }
  }
  if (ufos.length === 0) {
    const masters = (await loadMetadata())?.fontMasters
    if (Array.isArray(masters)) {
      const raws = new Map(
        masters.map((raw: Raw, index) => [getGlyphsMasterId(raw, index), raw])
      )
      for (const source of missing) {
        const raw = raws.get(source.id)
        if (raw) add(source, readGlyphsMasterGuidelines(raw))
      }
    }
  }
  return found.length === 0
    ? project
    : {
        ...project,
        sources: {
          ...project.sources,
          ...Object.fromEntries(found.map((source) => [source.id, source])),
        },
      }
}
