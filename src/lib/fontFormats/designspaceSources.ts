import type { Designspace } from '@/lib/fontFormats/designspace'
import type { UfoLayerRecord } from '@/lib/fontFormats/ufoTypes'
import {
  basename,
  dirname,
  joinRelativePath,
} from '@/lib/fontFormats/ufoWorkspace'

interface UfoFolder {
  relativePath: string
  layers: UfoLayerRecord[]
}

export interface MatchedSource<T extends UfoFolder> {
  source: Designspace['sources'][number]
  // The master's id in a project imported from these files.
  sourceId: string
  name: string
  ufo: T
  layer: UfoLayerRecord
  isDefaultLayer: boolean
}

// File names are relative to the designspace, UFO paths to the repository. The
// import and everything that writes the files back must agree on this.
export const matchDesignspaceSources = <T extends UfoFolder>(
  designspace: Designspace,
  ufos: readonly T[],
  designspacePath?: string | null
): MatchedSource<T>[] => {
  const baseDir = dirname(designspacePath ?? '')
  const usedIds = new Set<string>()
  const makeId = (name: string) => {
    const base = name || 'master'
    let id = base
    for (let counter = 2; usedIds.has(id); counter += 1) {
      id = `${base} (${counter})`
    }
    usedIds.add(id)
    return id
  }
  return designspace.sources.flatMap((source) => {
    const path = joinRelativePath(baseDir, source.filename)
    const ufo =
      ufos.find((item) => item.relativePath === path) ??
      ufos.find(
        (item) => basename(item.relativePath) === basename(source.filename)
      )
    const defaultLayer =
      ufo?.layers.find(({ layerId }) => layerId === 'public.default') ??
      ufo?.layers[0]
    const layer = source.layer
      ? ufo?.layers.find(({ layerId }) => layerId === source.layer)
      : defaultLayer
    if (!ufo || !layer) return []
    const name = source.layer ? `${source.name} · ${source.layer}` : source.name
    return [
      {
        source,
        sourceId: makeId(name),
        name,
        ufo,
        layer,
        isDefaultLayer: layer === defaultLayer,
      },
    ]
  })
}
