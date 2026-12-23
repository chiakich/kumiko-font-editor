import { toaster } from '@/components/ui/toaster'
import type { PathData } from '@/domain'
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
  canInterpolate,
  createContext,
  drafts,
  draftKeyOf,
  explainWhyNot,
  hasFiniteNodes,
  ISSUES,
  keepDraft,
  nameNewGlyph,
  requireMaster,
  UNUSABLE,
  type Draft,
  type DraftContext,
} from '@/features/common/assistant/draftContext'
import { drawGlyphSheet } from '@/features/common/assistant/drawGlyphSheet'
import {
  planLayout,
  readPartRequests,
  readWidth,
} from '@/features/common/assistant/partRequests'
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
  type LayoutPart,
} from '@/lib/components/glyphAssembly'
import { measureStemWidths } from '@/lib/components/partScaling/stems'
import { buildPathSvg } from '@/lib/glyph/glyphPreviewData'
import { useStore } from '@/store'
import { getDraftLayer } from '@/store/draftLayer'

const MAX_DRAFTS = 12
const MAX_SAVED = 50
const MAX_SHOWN_SOURCES = 5
const CLEAR_OVERLAP = 0.06
const SLIGHT_OVERLAP = 0.015

const roundBox = (box: Rect) =>
  Object.fromEntries(
    Object.entries(box).map(([side, value]) => [side, Math.round(value)])
  )

// How thick vertical and horizontal strokes are.
export const describeStrokes = (paths: PathData[]) => {
  const strokes = measureStemWidths(paths)
  return strokes ? [strokes.x, strokes.y].map(Math.round) : undefined
}

const describePart = ({
  layout,
  from,
  box,
  scale,
  otherSources,
  issues,
  paths,
}: AssembledPart) => ({
  part: layout.part,
  from,
  box: roundBox(box),
  strokes: describeStrokes(paths),
  scale: [scale.x, scale.y].map((value) => Math.round(value * 100) / 100),
  otherSources: otherSources.join('') || undefined,
  warnings:
    issues.length > 0 ? issues.map((issue) => ISSUES[issue]) : undefined,
})

const explainMissingPart = ({ otherCurves }: Assembly, layout: LayoutPart) => {
  const { part, from, pieces } = layout
  return otherCurves.includes(layout)
    ? `${from ?? 'The font'} has ${part} only with another kind of curves (cubic or quadratic) than the parts before it, and one glyph cannot mix them. Take the parts from characters with the same kind.`
    : from
      ? pieces
        ? `${from} does not have these pieces, or is not drawn or not reviewed yet.`
        : `${part} could not be taken out of ${from}. If you can see it there, look at ${from} with view_glyphs and "pieces", and name those of the part.`
      : `The font has no character to take ${part} from.`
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
  const key = draftKeyOf(project, character)
  const kept = drafts.get(key)
  const existing = findCharacter(fontData, character)
  const loaded = existing && (await loadGlyphs([existing.id]))[existing.id]
  const unitsPerEm = fontData.unitsPerEm ?? 1000
  const earlier = parts === undefined ? undefined : kept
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
    (earlier?.layout.length
      ? earlier.width === width
        ? earlier.settled
        : earlier.layout
      : undefined) ??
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
  const draft: Draft = {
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
  }
  keepDraft(key, draft, kept)
  const savedLayer =
    !kept && loaded && getDraftLayer(fontData, loaded, activeMasterId)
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
          kept?.isEdited
            ? ['The changes made with edit_draft are gone.']
            : savedLayer && savedLayer.paths.length > 0
              ? [
                  'If you repaired the saved glyph with edit_draft, that is not in this draft.',
                ]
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
