import type { FontData, GlyphData, GlyphLayerData, PathData } from '@/domain'
import { getActiveLayer } from '@/domain/glyphLayer'
import { frameOf } from '@/features/editor/leftPanel/utils/partGlyphs'
import type { PartSource } from '@/features/editor/leftPanel/hooks/usePartForms'
import { listSourcesTogether } from '@/font/fittingLayers'
import { haveCompatiblePaths } from '@/font/glyphCompatibility'
import { placePart } from '@/lib/components/partReplacement'
import type { PartSlot } from '@/lib/components/radicalForms'
import {
  createPartFitter,
  type FittedOutlines,
} from '@/lib/components/singlePart'
import type { MasterFill } from '@/store/types'

export interface FittedPart {
  glyphId: string
  paths: PathData[]
  // Only moved, as it is without the setting.
  isPlain: boolean
  // For the masters that lack the part as well.
  others: MasterFill[]
}

interface FitRequest {
  fontData: FontData
  glyph: GlyphData
  layer: GlyphLayerData
  slot: PartSlot
  // All that show how the font draws the part.
  sources: PartSource[]
  keepsMastersAlike: boolean
}

const MAX_TRIED = 4

const isAlike = (
  layer: GlyphLayerData,
  paths: PathData[],
  other: GlyphLayerData,
  otherPaths: PathData[]
) => haveCompatiblePaths({ ...layer, paths }, { ...other, paths: otherPaths })

const listMastersAlike = ({
  fontData,
  glyph,
  layer,
  keepsMastersAlike,
}: FitRequest) => {
  if (!keepsMastersAlike || (layer.type ?? 'master') !== 'master') {
    return []
  }
  return listSourcesTogether(
    fontData,
    layer.associatedMasterId ?? layer.id
  ).flatMap(({ id }): Array<Omit<MasterFill, 'paths'>> => {
    const other = getActiveLayer(glyph, id)
    const isWanted = other
      ? other.componentRefs.length === 0 &&
        isAlike(layer, layer.paths, other, other.paths)
      : layer.paths.length === 0
    return isWanted
      ? [
          {
            masterId: id,
            width: other?.metrics.width || layer.metrics.width,
            beside: other?.paths ?? [],
          },
        ]
      : []
  })
}

// The same outlines of the same character in another master.
const followSource = (source: PartSource, masterId: string) => {
  const other = getActiveLayer(source.glyph, masterId)
  const outlines = source.cut.map((path) => source.whole.indexOf(path))
  const cut = outlines.flatMap((outline) => other?.paths[outline] ?? [])
  const isSame =
    other &&
    other.componentRefs.length === 0 &&
    other.paths.length === source.whole.length &&
    isAlike(other, source.cut, other, cut)
  return isSame
    ? {
        ...source,
        cut,
        whole: other.paths,
        advanceWidth: other.metrics.width || source.advanceWidth,
      }
    : null
}

const toOrigin = ({
  glyphId,
  slot,
  cut,
  whole,
  advanceWidth,
}: Omit<PartSource, 'paths' | 'glyph'>) => ({
  character: glyphId,
  slot,
  drawn: { paths: whole, advanceWidth },
  outlines: cut.map((path) => whole.indexOf(path)),
})

export const createSourceFitter = (request: FitRequest) => {
  const { fontData, slot, layer, sources } = request
  const frameIn = (advanceWidth: number) => frameOf(fontData, advanceWidth)
  const fit = createPartFitter(sources.map(toOrigin), {
    ...frameIn(layer.metrics.width),
    slot,
    beside: layer.paths,
  })
  const known = new Map<PartSource, FittedOutlines | null>()
  const fitHere = (source: PartSource) => {
    if (!known.has(source)) {
      known.set(source, fit(toOrigin(source), source.paths))
    }
    return known.get(source) ?? null
  }

  const createFollower = (master: Omit<MasterFill, 'paths'>) => {
    const frame = frameIn(master.width)
    const fitThere = createPartFitter(
      sources.flatMap((source) => {
        const followed = followSource(source, master.masterId)
        return followed ? toOrigin(followed) : []
      }),
      { ...frame, slot, beside: master.beside }
    )
    return (source: PartSource, isPlain: boolean): MasterFill[] => {
      const followed = followSource(source, master.masterId)
      if (!followed) return []
      const from = {
        slot: source.slot,
        frame: frameIn(followed.advanceWidth),
      }
      const moved = placePart(followed.cut, from, { slot, frame })
      const fitted = isPlain ? null : fitThere(toOrigin(followed), moved)
      const paths = fitted?.paths ?? moved
      return [{ ...master, paths }]
    }
  }
  const followers = listMastersAlike(request).map(createFollower)

  const fitSource = (source: PartSource): FittedPart => {
    const fitted = fitHere(source)
    const isPlain = fitted === null
    return {
      glyphId: source.glyphId,
      paths: fitted?.paths ?? source.paths,
      isPlain,
      others: followers.flatMap((follow) => follow(source, isPlain)),
    }
  }

  return {
    fitSource,
    // The first that fits well, or at all, or else the first as it is.
    fitBest: (candidates: PartSource[]) => {
      const tried = candidates.slice(0, MAX_TRIED)
      const best =
        tried.find((source) => fitHere(source)?.isRough === false) ??
        tried.find(fitHere) ??
        tried[0]
      return best ? fitSource(best) : null
    },
  }
}
