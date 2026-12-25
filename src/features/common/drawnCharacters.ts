// The drawn characters of the font, to take parts from.

import type { FontData, GlyphData, PathData } from '@/domain'
import {
  findCharacter,
  loadGlyphs,
} from '@/features/common/assistant/assistantProject'
import { getUnfinished } from '@/features/common/unfinished/unfinishedStore'
import type { DrawnCharacter } from '@/lib/components/glyphAssembly'
import { isEmptyGlyphToEdit } from '@/lib/glyph/glyphBlankness'
import { needsReview } from '@/lib/glyph/glyphReview'
import { getGlyphUnicodes } from '@/lib/glyph/glyphUnicode'
import { listUndrawnShapes } from '@/lib/glyph/undrawnShapes'
import { getKumikoComponentRefMatrix } from '@/lib/project/kumikoFontDataAdapter'
import { unicodeHexToCharacter } from '@/lib/project/unicode'
import { getDraftLayer } from '@/store/draftLayer'

const MAX_COMPONENT_DEPTH = 5

interface FontMaster {
  fontData: FontData
  activeMasterId: string | null
}

// Outlines of a layer with its components drawn in.
export const flattenLayer = (
  master: FontMaster,
  glyphs: Record<string, GlyphData>,
  id: string,
  depth = 0
): PathData[] | null => {
  const glyph = glyphs[id]
  const layer =
    glyph && getDraftLayer(master.fontData, glyph, master.activeMasterId)
  if (!layer || depth > MAX_COMPONENT_DEPTH) {
    return null
  }
  const paths = layer.paths.filter(({ nodes }) => nodes.length > 0)
  for (const ref of layer.componentRefs) {
    const inner = flattenLayer(master, glyphs, ref.glyphId, depth + 1)
    if (!inner) {
      return null
    }
    const { a, b, c, d, e, f } = getKumikoComponentRefMatrix(ref)
    paths.push(
      ...inner.map((path) => ({
        ...path,
        id: `${ref.id}/${path.id}`,
        nodes: path.nodes.map((node) => ({
          ...node,
          x: a * node.x + c * node.y + e,
          y: b * node.x + d * node.y + f,
        })),
      }))
    )
  }
  return paths
}

export const listDrawnCharacters = ({ glyphs }: Pick<FontData, 'glyphs'>) => {
  const unfinished = getUnfinished()
  return Object.values(glyphs).flatMap((glyph) =>
    // A draft would hand on its flaws.
    isEmptyGlyphToEdit(glyph) || needsReview(glyph) || unfinished.has(glyph.id)
      ? []
      : getGlyphUnicodes(glyph).flatMap(
          (unicode) => unicodeHexToCharacter(unicode) ?? []
        )
  )
}

// Without those that this master lacks, or that are not all shown here.
export const loadDrawnCharacters = async (
  masters: FontMaster[],
  characters: string[]
): Promise<Array<Map<string, DrawnCharacter>>> => {
  const [first] = masters
  const ids = new Map(
    characters.flatMap((character) => {
      const glyph = first && findCharacter(first.fontData, character)
      return glyph ? [[character, glyph.id] as const] : []
    })
  )
  const glyphs = await loadGlyphs([...new Set(ids.values())])
  for (const [character, id] of ids) {
    const glyph = glyphs[id]
    if (!glyph || listUndrawnShapes(glyph, glyphs).length > 0) {
      ids.delete(character)
    }
  }
  return masters.map((master) => {
    const drawn = new Map<string, DrawnCharacter>()
    for (const [character, id] of ids) {
      const paths = flattenLayer(master, glyphs, id)
      const layer =
        glyphs[id] &&
        getDraftLayer(master.fontData, glyphs[id], master.activeMasterId)
      if (paths?.length && layer) {
        drawn.set(character, { paths, advanceWidth: layer.metrics.width })
      }
    }
    return drawn
  })
}
