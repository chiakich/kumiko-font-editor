// What is known about the drafts of the assistant and the font they are for.

import type { FontData, GlyphData, GlyphLayerData, PathData } from '@/domain'
import {
  findCharacter,
  getProject,
  loadGlyphs,
} from '@/features/common/assistant/assistantProject'
import { checkGlyphInterpolationCompatibility } from '@/font/glyphCompatibility'
import type { DrawnCharacter, LayoutPart } from '@/lib/components/glyphAssembly'
import { canShareLayer } from '@/lib/components/partReplacement'
import type { PartScalingIssue } from '@/lib/components/partScaling'
import {
  isEmptyGlyphToEdit,
  isKnownBlankGlyph,
} from '@/lib/glyph/glyphBlankness'
import { isUnchangedSinceDraft, needsReview } from '@/lib/glyph/glyphReview'
import { getGlyphUnicodes } from '@/lib/glyph/glyphUnicode'
import { listUndrawnShapes } from '@/lib/glyph/undrawnShapes'
import {
  getEstimatedCompositionMap,
  getGlyphwikiCompositionMap,
  type GlyphwikiPartPlacement,
} from '@/lib/glyph/glyphwikiComposition'
import {
  canonicalizeComponent,
  getGlyphwikiVariantMap,
} from '@/lib/glyph/glyphwikiVariants'
import { getKumikoComponentRefMatrix } from '@/lib/project/kumikoFontDataAdapter'
import { unicodeHexToCharacter } from '@/lib/project/unicode'
import { getDraftLayer } from '@/store/draftLayer'
const MAX_KEPT_DRAFTS = 500
const MAX_COMPONENT_DEPTH = 5

export const ISSUES: Record<PartScalingIssue, string> = {
  empty: 'The source is empty.',
  invalidBox: 'The box has no size.',
  openPath: 'The source has open outlines, so it was not resized.',
  tooManyNodes:
    'The source has too many points, so it was not resized. Take the part from another character.',
  manyNodes:
    'The source has many points, so slanted strokes may have changed their weight.',
  noStems: 'No strokes were found, so their weight may be off.',
  tooSmall: 'The box is too small for the strokes.',
  extremeRatio: 'The part was resized by more than half or double.',
  crossing: 'Outlines cross.',
  flippedContour: 'A counter closed up.',
  collapsedCounter: 'A counter became very narrow.',
  unevenStems: 'Some strokes changed their weight.',
  thinnedStems: 'Strokes were made thinner to fit.',
  distortedDetails: 'Stroke ends changed their shape.',
}

// A box just under a stroke is normal for parts such as 一, so tooSmall is not here.
export const UNUSABLE = new Set<PartScalingIssue>([
  'empty',
  'invalidBox',
  'openPath',
  'tooManyNodes',
  'flippedContour',
])

export interface Draft {
  layout: LayoutPart[]
  // The same with the boxes and sources that the draft ended up with.
  settled: LayoutPart[]
  paths: PathData[]
  width: number
  isComplete: boolean
  // Changed by edit_draft, which building it again undoes.
  isEdited?: boolean
}

// By project, master and character, so that a later call can adjust them.
export const drafts = new Map<string, Draft>()
export const draftKeyOf = (
  { projectId, activeMasterId }: ReturnType<typeof getProject>,
  character: string
) => [projectId, activeMasterId, character].join('/')

// Two calls at the same time would otherwise undo each other.
export const keepDraft = (
  key: string,
  draft: Draft,
  earlier: Draft | undefined
) => {
  if (drafts.get(key) !== earlier) {
    throw new Error(
      'Nothing was changed. Another call changed this draft at the same time. Look at it again and make one call after the other.'
    )
  }
  drafts.delete(key)
  drafts.set(key, draft)
  if (drafts.size > MAX_KEPT_DRAFTS) {
    drafts.delete(drafts.keys().next().value!)
  }
}

export const requireMaster = ({
  fontData,
  activeMasterId,
}: ReturnType<typeof getProject>) => {
  if (Object.keys(fontData.sources ?? {}).length > 1 && !activeMasterId) {
    throw new Error(
      'The user is looking at a style between two masters. Ask them to select a master first.'
    )
  }
}

// Outlines of a layer with its components drawn in.
export const flattenLayer = (
  project: ReturnType<typeof getProject>,
  glyphs: Record<string, GlyphData>,
  id: string,
  depth = 0
): PathData[] | null => {
  const glyph = glyphs[id]
  const layer =
    glyph && getDraftLayer(project.fontData, glyph, project.activeMasterId)
  if (!layer || depth > MAX_COMPONENT_DEPTH) {
    return null
  }
  const paths = layer.paths.filter(({ nodes }) => nodes.length > 0)
  for (const ref of layer.componentRefs) {
    const inner = flattenLayer(project, glyphs, ref.glyphId, depth + 1)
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

const listDrawnCharacters = ({ glyphs }: FontData) =>
  Object.values(glyphs).flatMap((glyph) =>
    // A draft would hand on its flaws.
    isEmptyGlyphToEdit(glyph) || needsReview(glyph)
      ? []
      : getGlyphUnicodes(glyph).flatMap(
          (unicode) => unicodeHexToCharacter(unicode) ?? []
        )
  )

export const nameNewGlyph = (character: string) => {
  const unicode = character
    .codePointAt(0)!
    .toString(16)
    .toUpperCase()
    .padStart(4, '0')
  const name = `${unicode.length > 4 ? 'u' : 'uni'}${unicode}`
  return { id: name, name, unicode }
}

const isBlankOnPurpose = (character: string, glyph: GlyphData | undefined) => {
  const { unicode, ...named } = nameNewGlyph(character)
  return (
    isKnownBlankGlyph({ ...named, unicodes: [unicode] }) ||
    Boolean(glyph && isKnownBlankGlyph(glyph))
  )
}

const listOtherLayers = (glyph: GlyphData, layer: GlyphLayerData | null) =>
  Object.values(glyph.layers ?? {}).filter(
    ({ id, type }) => id !== layer?.id && type !== 'backup'
  )

export const canInterpolate = (
  { fontData, activeMasterId }: ReturnType<typeof getProject>,
  glyph: GlyphData | undefined,
  paths: PathData[]
) =>
  !glyph ||
  Object.keys(fontData.sources ?? {}).length < 2 ||
  listOtherLayers(glyph, getDraftLayer(fontData, glyph, activeMasterId))
    .filter(
      (other) =>
        (other.type ?? 'master') === 'master' &&
        (other.paths.length > 0 || other.componentRefs.length > 0)
    )
    .every(
      (other) =>
        checkGlyphInterpolationCompatibility([
          other,
          { ...other, paths, componentRefs: [] },
        ]).compatible
    )

export const explainWhyNot = (
  character: string,
  fontData: FontData,
  glyph: GlyphData | undefined,
  activeMasterId: string | null,
  paths: PathData[]
) => {
  if (isBlankOnPurpose(character, glyph)) {
    return 'This character is blank on purpose.'
  }
  if (!glyph) {
    return null
  }
  const layer = getDraftLayer(fontData, glyph, activeMasterId)
  if (
    layer &&
    (layer.paths.length > 0 || layer.componentRefs.length > 0) &&
    !isUnchangedSinceDraft(glyph, layer)
  ) {
    return 'The font already has this character drawn. Only the user can replace it.'
  }
  return listOtherLayers(glyph, layer).every((other) =>
    canShareLayer(other.paths, paths)
  )
    ? null
    : 'The other masters of this glyph use another kind of curves.'
}

export const hasFiniteNodes = (paths: PathData[]) =>
  paths.every(({ nodes }) =>
    nodes.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))
  )

export interface DraftContext {
  project: ReturnType<typeof getProject>
  compositionMap: Map<string, GlyphwikiPartPlacement[]>
  isEstimated: (character: string) => boolean
  toForm: (part: string) => string
  drawnCharacters: string[]
  loadCharacters: (
    characters: string[]
  ) => Promise<ReadonlyMap<string, DrawnCharacter>>
}

export const createContext = async (): Promise<DraftContext> => {
  const project = getProject()
  requireMaster(project)
  const [knownMap, estimatedMap, variantMap] = await Promise.all([
    getGlyphwikiCompositionMap(),
    getEstimatedCompositionMap(),
    getGlyphwikiVariantMap(),
  ])
  const { fontData, activeMasterId } = project
  const known = new Map<string, DrawnCharacter>()
  return {
    project,
    compositionMap: new Map([...estimatedMap, ...knownMap]),
    isEstimated: (character) => !knownMap.has(character),
    toForm: (part) => canonicalizeComponent(variantMap, part),
    drawnCharacters: listDrawnCharacters(fontData),
    loadCharacters: async (characters) => {
      const ids = new Map(
        characters
          .filter((character) => !known.has(character))
          .flatMap((character) => {
            const glyph = findCharacter(fontData, character)
            return glyph ? [[character, glyph.id] as const] : []
          })
      )
      const glyphs = await loadGlyphs([...new Set(ids.values())])
      for (const [character, id] of ids) {
        const isWhole =
          glyphs[id] && listUndrawnShapes(glyphs[id], glyphs).length === 0
        const paths = isWhole && flattenLayer(project, glyphs, id)
        const layer =
          glyphs[id] && getDraftLayer(fontData, glyphs[id], activeMasterId)
        if (paths && paths.length > 0 && layer) {
          known.set(character, { paths, advanceWidth: layer.metrics.width })
        }
      }
      return known
    },
  }
}
