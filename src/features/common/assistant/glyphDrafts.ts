import { toaster } from '@/components/ui/toaster'
import type { FontData, GlyphData, GlyphLayerData, PathData } from '@/domain'
import { getGlyphLayer } from '@/domain/glyphLayer'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { canAssistantWrite } from '@/features/common/assistant/assistantPermission'
import {
  asText,
  findCharacter,
  getProject,
  loadGlyphs,
  requireSameProject,
  type Arguments,
} from '@/features/common/assistant/assistantProject'
import {
  planLayout,
  readPartRequests,
  readWidth,
} from '@/features/common/assistant/partRequests'
import { drawGlyphSheet } from '@/features/common/assistant/drawGlyphSheet'
import { checkGlyphInterpolationCompatibility } from '@/font/glyphCompatibility'
import i18n from '@/i18n'
import {
  getFontVerticalBox,
  mapFontUnitsToGlyphwikiBox,
  type Rect,
} from '@/lib/components/componentAssembly'
import {
  assembleGlyph,
  type AssembledPart,
  type Assembly,
  type DrawnCharacter,
  type LayoutPart,
} from '@/lib/components/glyphAssembly'
import { canShareLayer } from '@/lib/components/partReplacement'
import type { PartScalingIssue } from '@/lib/components/partScaling'
import {
  isEmptyGlyphToEdit,
  isKnownBlankGlyph,
} from '@/lib/glyph/glyphBlankness'
import { buildPathSvg } from '@/lib/glyph/glyphPreviewData'
import { isUnchangedSinceDraft, needsReview } from '@/lib/glyph/glyphReview'
import { getGlyphUnicodes } from '@/lib/glyph/glyphUnicode'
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
import { useStore } from '@/store'
import { getDraftLayer } from '@/store/draftLayer'

const MAX_DRAFTS = 12
const MAX_SAVED = 50
const MAX_KEPT_DRAFTS = 500
const MAX_SHOWN_SOURCES = 5
const MAX_COMPONENT_DEPTH = 5
const CLEAR_OVERLAP = 0.06
const SLIGHT_OVERLAP = 0.015

const ISSUES: Record<PartScalingIssue, string> = {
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
const UNUSABLE = new Set<PartScalingIssue>([
  'empty',
  'invalidBox',
  'openPath',
  'tooManyNodes',
  'flippedContour',
])

interface Draft {
  layout: LayoutPart[]
  // The same with the boxes and sources that the draft ended up with.
  settled: LayoutPart[]
  paths: PathData[]
  width: number
  isComplete: boolean
}

// By project, master and character, so that a later call can adjust them.
const drafts = new Map<string, Draft>()
const draftKeyOf = (
  { projectId, activeMasterId }: ReturnType<typeof getProject>,
  character: string
) => [projectId, activeMasterId, character].join('/')

const keepDraft = (key: string, draft: Draft) => {
  drafts.delete(key)
  drafts.set(key, draft)
  if (drafts.size > MAX_KEPT_DRAFTS) {
    drafts.delete(drafts.keys().next().value!)
  }
}

const requireMaster = ({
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
const flattenLayer = (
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
  const paths = [...layer.paths]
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

const roundBox = (box: Rect) =>
  Object.fromEntries(
    Object.entries(box).map(([side, value]) => [side, Math.round(value)])
  )

const describePart = ({
  layout,
  from,
  box,
  scale,
  otherSources,
  issues,
}: AssembledPart) => ({
  part: layout.part,
  from,
  box: roundBox(box),
  scale: [scale.x, scale.y].map((value) => Math.round(value * 100) / 100),
  otherSources: otherSources.join('') || undefined,
  warnings:
    issues.length > 0 ? issues.map((issue) => ISSUES[issue]) : undefined,
})

const listDrawnCharacters = ({ glyphs }: FontData) =>
  Object.values(glyphs).flatMap((glyph) =>
    // A draft would hand on its flaws.
    isEmptyGlyphToEdit(glyph) || needsReview(glyph)
      ? []
      : getGlyphUnicodes(glyph).flatMap(
          (unicode) => unicodeHexToCharacter(unicode) ?? []
        )
  )

const nameNewGlyph = (character: string) => {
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

const canInterpolate = (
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

const explainWhyNot = (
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

const explainMissingPart = ({ otherCurves }: Assembly, layout: LayoutPart) => {
  const { part, from } = layout
  return otherCurves.includes(layout)
    ? `${from ?? 'The font'} has ${part} only with another kind of curves (cubic or quadratic) than the parts before it, and one glyph cannot mix them. Take the parts from characters with the same kind.`
    : from
      ? `${part} could not be taken out of ${from}.`
      : `The font has no character to take ${part} from.`
}

const hasFiniteNodes = (paths: PathData[]) =>
  paths.every(({ nodes }) =>
    nodes.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))
  )

interface DraftContext {
  project: ReturnType<typeof getProject>
  compositionMap: Map<string, GlyphwikiPartPlacement[]>
  isEstimated: (character: string) => boolean
  toForm: (part: string) => string
  drawnCharacters: string[]
  loadCharacters: (
    characters: string[]
  ) => Promise<ReadonlyMap<string, DrawnCharacter>>
}

const createContext = async (): Promise<DraftContext> => {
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
        const paths = flattenLayer(project, glyphs, id)
        const layer =
          glyphs[id] && getDraftLayer(fontData, glyphs[id], activeMasterId)
        if (paths?.length && layer) {
          known.set(character, { paths, advanceWidth: layer.metrics.width })
        }
      }
      return known
    },
  }
}

const draftGlyph = async (
  context: DraftContext,
  { character, parts, width: wantedWidth }: Arguments
) => {
  const { project, compositionMap, toForm } = context
  const { fontData, activeMasterId } = project
  if (typeof character !== 'string' || [...character].length !== 1) {
    throw new Error('"character" must be one character.')
  }
  const existing = findCharacter(fontData, character)
  const loaded = existing && (await loadGlyphs([existing.id]))[existing.id]
  const key = draftKeyOf(project, character)
  const unitsPerEm = fontData.unitsPerEm ?? 1000
  const earlier = parts === undefined ? undefined : drafts.get(key)
  const width =
    readWidth(wantedWidth, unitsPerEm) ??
    (earlier?.width ||
      (
        (loaded && getDraftLayer(fontData, loaded, activeMasterId)) ??
        getGlyphLayer(loaded, null)
      )?.metrics.width ||
      unitsPerEm)
  const verticalBox = getFontVerticalBox(fontData)
  const requests = readPartRequests(
    parts,
    {
      xMin: 0,
      xMax: width,
      yMin: verticalBox.bottom,
      yMax: verticalBox.top,
    },
    unitsPerEm
  )
  const layout = planLayout(
    (earlier && (earlier.width === width ? earlier.settled : earlier.layout)) ??
      (compositionMap.get(character) ?? []).map(({ char, box }) => ({
        part: char,
        slot: box,
      })),
    requests,
    toForm,
    (box) => mapFontUnitsToGlyphwikiBox(box, width, verticalBox)
  )
  if (layout.length === 0) {
    throw new Error(
      'Kumiko does not know the parts of this character. Give "parts", each with a box.'
    )
  }
  const assembly = await assembleGlyph({
    character,
    layout,
    compositionMap,
    drawnCharacters: context.drawnCharacters,
    loadCharacters: context.loadCharacters,
    toForm,
    advanceWidth: width,
    verticalBox,
  })
  const paths = assembly.parts.flatMap((part) => part.paths)
  const isBroken =
    !hasFiniteNodes(paths) ||
    assembly.parts.some(({ issues }) =>
      issues.some((issue) => UNUSABLE.has(issue))
    )
  const isComplete =
    assembly.missing.length === 0 && paths.length > 0 && !isBroken
  requireSameProject(project)
  keepDraft(key, {
    layout: [...assembly.parts.map((part) => part.layout), ...assembly.missing],
    settled: [
      ...assembly.parts.map(({ layout, box, from }) => ({
        ...layout,
        box,
        from,
      })),
      ...assembly.missing,
    ],
    paths,
    width,
    isComplete,
  })
  const problem = isComplete
    ? explainWhyNot(character, fontData, loaded, activeMasterId, paths)
    : isBroken
      ? 'A part could not be resized. Take it from another character or give it another box.'
      : 'Some parts are missing.'
  return {
    paths,
    width,
    sources: [...new Set(assembly.parts.map(({ from }) => from))],
    report: {
      character,
      width,
      parts: assembly.parts.map(describePart),
      missingParts:
        assembly.missing.length > 0
          ? assembly.missing.map((layout) => ({
              part: layout.part,
              problem: explainMissingPart(assembly, layout),
            }))
          : undefined,
      warning:
        [
          assembly.overlap > CLEAR_OVERLAP
            ? ['Parts overlap.']
            : assembly.overlap > SLIGHT_OVERLAP
              ? ['Parts touch each other. Check whether they should.']
              : [],
          !requests && context.isEstimated(character)
            ? [
                'Where the parts go is only a rough guess here. Compare it with similar characters of the font.',
              ]
            : [],
          isComplete && !canInterpolate(project, loaded, paths)
            ? [
                'The contours or points do not match the other masters of this glyph, so it cannot be interpolated between them. Taking the parts from the same characters as there may help.',
              ]
            : [],
        ]
          .flat()
          .join(' ') || undefined,
      canBeSaved: problem === null,
      problem: problem ?? undefined,
    },
  }
}

export const draftGlyphs = async ({ glyphs }: Arguments) => {
  const wanted: Arguments[] = Array.isArray(glyphs) ? glyphs : []
  const requests = wanted.slice(0, MAX_DRAFTS)
  if (requests.length === 0) {
    throw new Error('"glyphs" must list what to draft.')
  }
  const context = await createContext()
  const reports: unknown[] = []
  const sheet: Parameters<typeof drawGlyphSheet>[0] = []
  let sources: string[] = []
  for (const request of requests) {
    try {
      const draft = await draftGlyph(context, request)
      reports.push(draft.report)
      sources = draft.sources
      if (draft.paths.length > 0) {
        sheet.push({
          label: `${String(request.character)} (draft)`,
          width: draft.width,
          shapes: [{ d: buildPathSvg({ paths: draft.paths }) }],
        })
      }
    } catch (error) {
      requireSameProject(context.project)
      reports.push({
        character: request?.character,
        canBeSaved: false,
        problem: error instanceof Error ? error.message : String(error),
      })
    }
    // Lets the editor answer to the user in between.
    if (document.visibilityState === 'visible') {
      await new Promise((resolve) => setTimeout(resolve))
    }
  }
  for (const request of wanted.slice(MAX_DRAFTS)) {
    reports.push({
      character: request?.character,
      canBeSaved: false,
      problem: `Not drafted: one call drafts at most ${MAX_DRAFTS} characters. Call again for this one.`,
    })
  }
  if (requests.length === 1) {
    const drawn = await context.loadCharacters(sources)
    for (const source of sources.slice(0, MAX_SHOWN_SOURCES)) {
      const { paths, advanceWidth } = drawn.get(source)!
      sheet.push({
        label: source,
        width: advanceWidth,
        shapes: [{ d: buildPathSvg({ paths }) }],
      })
    }
  }
  return [
    ...(sheet.length > 0
      ? [
          {
            type: 'image' as const,
            mimeType: 'image/png',
            data: await drawGlyphSheet(sheet, {
              ...getFontVerticalBox(context.project.fontData),
              guides: true,
            }),
          },
        ]
      : []),
    asText(reports),
  ]
}

const requirePermission = () => {
  if (!canAssistantWrite()) {
    throw new Error(
      'The user has not allowed adding glyphs. Ask them to turn on "允許新增字形" (Allow adding glyphs) under Settings > AI assistant in Kumiko.'
    )
  }
}

// What is added now would be dropped when the user loads the other version.
const requireNoConflict = () => {
  if (useStore.getState().hasSaveConflict) {
    throw new Error(
      'Kumiko cannot save this font now, because another window changed it too. Ask the user to settle that in Kumiko first.'
    )
  }
}

export const saveGlyphs = async ({ characters }: Arguments) => {
  requirePermission()
  const requested = [
    ...new Set((Array.isArray(characters) ? characters : []).map(String)),
  ]
  const wanted = requested.slice(0, MAX_SAVED)
  if (wanted.length === 0) {
    throw new Error('"characters" must list what to save.')
  }
  const opened = getProject()
  const { fontData } = opened
  requireMaster(opened)
  requireSameProject(opened)
  requireNoConflict()
  const loaded = await loadGlyphs(
    wanted.flatMap((character) => findCharacter(fontData, character)?.id ?? [])
  )

  // Nothing may wait from here on, or the user could edit in between.
  requireSameProject(opened)
  requireNoConflict()
  requirePermission()
  useStore.getState().hydrateGlyphGeometry(
    Object.values(loaded).filter(({ id }) => {
      const current = getProject().fontData.glyphs[id]
      return current && !isGlyphGeometryLoaded(current)
    }),
    { geometryOnly: true }
  )
  const project = getProject()
  const problems: Array<{ character: string; problem: string }> = []
  const characterByGlyphId = new Map<string, string>()
  const ready = wanted.flatMap((character) => {
    const draft = drafts.get(draftKeyOf(project, character))
    const existing = findCharacter(project.fontData, character)
    const glyph = existing
      ? { id: existing.id, name: existing.name, unicode: null }
      : nameNewGlyph(character)
    const problem = !draft
      ? 'There is no draft of this character. Call draft_glyphs first.'
      : !draft.isComplete
        ? 'The draft is not complete.'
        : !existing && project.fontData.glyphs[glyph.id]
          ? `Another glyph is already named ${glyph.id}.`
          : characterByGlyphId.has(glyph.id)
            ? `It is the same glyph as ${characterByGlyphId.get(glyph.id)}, so only one of them can be saved.`
            : explainWhyNot(
                character,
                project.fontData,
                existing,
                project.activeMasterId,
                draft.paths
              )
    if (!draft || problem) {
      problems.push({ character, problem: problem! })
      return []
    }
    characterByGlyphId.set(glyph.id, character)
    return [{ character, glyph, paths: draft.paths, width: draft.width }]
  })
  const savedIds = new Set(useStore.getState().saveGlyphDrafts(ready))
  const saved = ready.filter(({ glyph }) => savedIds.has(glyph.id))
  if (saved.length > 0) {
    toaster.create({
      title: i18n.t('assistant.saved', { count: saved.length }),
      description: i18n.t('assistant.savedHint'),
      type: 'info',
      duration: 6000,
      closable: true,
    })
  }
  return asText({
    saved: saved.map(({ character }) => character).join(''),
    notSaved: [
      ...problems,
      ...ready
        .filter(({ glyph }) => !savedIds.has(glyph.id))
        .map(({ character }) => ({ character, problem: 'It was not saved.' })),
      ...requested.slice(MAX_SAVED).map((character) => ({
        character,
        problem: `One call saves at most ${MAX_SAVED} characters. Call again for this one.`,
      })),
    ],
    master:
      Object.keys(project.fontData.sources ?? {}).length > 1
        ? project.fontData.sources?.[project.activeMasterId ?? '']?.name
        : undefined,
  })
}
