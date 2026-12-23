import type { PathData } from '@/domain'
import { isOffCurveNode } from '@/domain'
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
  UNUSABLE,
  type Draft,
  type DraftContext,
} from '@/features/common/assistant/draftContext'
import {
  drawGlyphSheet,
  markPieces,
  type SheetGlyph,
} from '@/features/common/assistant/drawGlyphSheet'
import {
  isRect,
  checkReach,
  readBox,
  readPieces,
} from '@/features/common/assistant/partRequests'
import {
  getFontVerticalBox,
  getPathsBounds,
  type Rect,
} from '@/lib/components/componentAssembly'
import {
  editPieces,
  listPieces,
  measurePiece,
  placePiece,
  type PieceEdit,
} from '@/lib/components/outlinePieces'
import { canShareLayer } from '@/lib/components/partReplacement'
import { measureStemWidths } from '@/lib/components/partScaling/stems'
import { buildPathSvg } from '@/lib/glyph/glyphPreviewData'
import { isUnchangedSinceDraft } from '@/lib/glyph/glyphReview'
import { getDraftLayer } from '@/store/draftLayer'

const MAX_EDITS = 50
const MAX_SHOWN_PIECES = 4
const PICTURE_SIZE = 460

const isPoint = (value: unknown): value is { x: number; y: number } =>
  typeof value === 'object' &&
  value !== null &&
  Number.isFinite((value as { x: number }).x) &&
  Number.isFinite((value as { y: number }).y)

interface AddedPieces {
  from: string
  pieces: number[]
  box?: Rect
}

const readEdits = (
  value: unknown,
  pieces: PathData[][],
  glyphBox: Rect,
  unitsPerEm: number
) => {
  const edits: PieceEdit[] = []
  const added: AddedPieces[] = []
  if (value !== undefined && !Array.isArray(value)) {
    throw new Error('"edits" must be a list.')
  }
  if ((value?.length ?? 0) > MAX_EDITS) {
    throw new Error(`One call takes at most ${MAX_EDITS} edits.`)
  }
  for (const edit of (value ?? []) as Arguments[]) {
    if (edit?.from !== undefined) {
      if (edit.piece !== undefined || edit.move !== undefined) {
        throw new Error(
          'An edit with "from" adds strokes, so it takes only "pieces" and "box". Use another edit for "piece".'
        )
      }
      const from = String(edit.from)
      added.push({
        from,
        pieces: readPieces(edit.pieces, from),
        box: readBox(edit.box, `the pieces of ${from}`, glyphBox, unitsPerEm),
      })
      continue
    }
    const piece = Number(edit?.piece) - 1
    if (!pieces[piece]) {
      throw new Error(
        `Each edit needs "piece", a number from 1 to ${pieces.length}, or "from" with "pieces".`
      )
    }
    const name = `piece ${piece + 1}`
    const count = pieces[piece].reduce(
      (sum, { nodes }) => sum + nodes.length,
      0
    )
    const { move, points, cut } = edit
    if (
      cut !== undefined &&
      !(Array.isArray(cut) && cut.length === 2 && cut.every(isPoint))
    ) {
      throw new Error(`"cut" of ${name} needs two points with x and y.`)
    }
    if (move !== undefined && !isPoint(move)) {
      throw new Error(`"move" of ${name} needs x and y in font units.`)
    }
    if (
      points !== undefined &&
      !(
        Array.isArray(points) &&
        points.every(
          (entry: Arguments) =>
            Number.isInteger(entry?.point) &&
            Number(entry.point) >= 1 &&
            Number(entry.point) <= count &&
            isPoint(entry)
        )
      )
    ) {
      throw new Error(
        `Each of "points" of ${name} needs "point" from 1 to ${count}, and its new x and y.`
      )
    }
    const box = readBox(edit.box, name, glyphBox, unitsPerEm)
    if (edit.remove !== true && !move && !box && !points && !cut) {
      throw new Error(
        `Say what to do with ${name}: "remove", "cut", "move", "box" or "points".`
      )
    }
    edits.push({
      piece,
      isRemoved: edit.remove === true,
      cut: cut as PieceEdit['cut'],
      shift: move,
      box,
      points: points?.map(({ point, x, y }: Arguments) => ({
        point: Number(point) - 1,
        x: Number(x),
        y: Number(y),
      })),
    })
  }
  const cutPieces = new Set(
    edits.flatMap(({ piece, cut }) => (cut ? piece : []))
  )
  for (const { piece, isRemoved, shift, box, points } of edits) {
    if (cutPieces.has(piece) && (isRemoved || shift || box || points)) {
      throw new Error(
        `Nothing was changed. Cut piece ${piece + 1} in a call of its own. That gives its parts new numbers, by which you can remove or change them in the next call.`
      )
    }
  }
  return { edits, added }
}

// A saved draft can be changed too, even after the tab was reloaded.
const findSavedDraft = async (
  { project }: DraftContext,
  character: string
): Promise<Draft> => {
  const existing = findCharacter(project.fontData, character)
  const glyph = existing && (await loadGlyphs([existing.id]))[existing.id]
  const layer =
    glyph && getDraftLayer(project.fontData, glyph, project.activeMasterId)
  if (!layer?.paths.length || !isUnchangedSinceDraft(glyph!, layer)) {
    throw new Error(
      `There is no draft of ${character}. Call draft_glyphs first.`
    )
  }
  return {
    layout: [],
    settled: [],
    paths: layer.paths,
    width: layer.metrics.width,
    isComplete: true,
  }
}

const takePieces = async (
  context: DraftContext,
  { from, pieces: numbers, box }: AddedPieces
) => {
  const source = context.drawnCharacters.includes(from)
    ? (await context.loadCharacters([from])).get(from)
    : undefined
  if (!source) {
    throw new Error(
      `${from} is not drawn in the font, or it still waits for review.`
    )
  }
  const pieces = listPieces(source.paths)
  if (numbers.some((number) => !pieces[number])) {
    throw new Error(`${from} has only the pieces 1 to ${pieces.length}.`)
  }
  // The same strokes may be added twice, and pieces are told apart as objects.
  const taken = numbers.flatMap((number) =>
    pieces[number]!.map((path) => ({ ...path }))
  )
  if (taken.some(({ closed }) => !closed)) {
    throw new Error(`Nothing was changed. ${from} has open outlines there.`)
  }
  return box ? placePiece(taken, box) : { paths: taken, issues: [] }
}

const describePieces = (pieces: PathData[][]) =>
  pieces.map((piece, index) => {
    const { xMin, yMin, xMax, yMax } = measurePiece(piece)
    const strokes = measureStemWidths(piece)
    return {
      piece: index + 1,
      box: [xMin, yMin, xMax, yMax].map(Math.round),
      strokes: strokes && [strokes.x, strokes.y].map(Math.round),
      points: piece.reduce((sum, { nodes }) => sum + nodes.length, 0),
    }
  })

interface Closeup {
  piece: number
  area: Rect
}

const readCloseups = (value: unknown, pieces: PathData[][]): Closeup[] =>
  (Array.isArray(value) ? value : [])
    .slice(0, MAX_SHOWN_PIECES)
    .flatMap((wanted: Arguments | null) => {
      const { piece: number, box } = wanted ?? {}
      const piece = pieces[Number(number) - 1]
      return piece
        ? {
            piece: Number(number),
            area: isRect(box) ? box : getPathsBounds(piece)!,
          }
        : []
    })

const listPoints = (piece: PathData[], area: Rect) =>
  piece
    .flatMap(({ nodes }) => nodes)
    .map((node, index) => ({
      x: Math.round(node.x),
      y: Math.round(node.y),
      number: index + 1,
      isHandle: isOffCurveNode(node),
    }))
    .filter(
      ({ x, y }) =>
        x >= area.xMin && x <= area.xMax && y >= area.yMin && y <= area.yMax
    )

const magnify = (
  { piece, area }: Closeup,
  pieces: PathData[][],
  paths: PathData[],
  width: number
): SheetGlyph => ({
  label: `points of piece ${piece}`,
  width,
  shapes: [{ d: buildPathSvg({ paths }) }],
  isPale: true,
  view: area,
  marks: listPoints(pieces[piece - 1]!, area).map(
    ({ x, y, number, isHandle }) => ({
      x,
      y,
      text: String(number),
      kind: isHandle ? 'handle' : 'point',
    })
  ),
})

export const editDraft = async ({
  character: name,
  edits: wanted,
  showPoints,
}: Arguments) => {
  const character = String(name)
  // Read before the first wait, to notice other calls in between.
  const key = draftKeyOf(getProject(), character)
  const kept = drafts.get(key)
  const context = await createContext()
  const { project } = context
  const { fontData, activeMasterId } = project
  requireSameProject(project)
  const draft = kept ?? (await findSavedDraft(context, character))
  const verticalBox = getFontVerticalBox(fontData)
  const unitsPerEm = fontData.unitsPerEm ?? 1000
  const glyphBox: Rect = {
    xMin: 0,
    xMax: draft.width,
    yMin: verticalBox.bottom,
    yMax: verticalBox.top,
  }
  const { edits, added } = readEdits(
    wanted,
    listPieces(draft.paths),
    glyphBox,
    unitsPerEm
  )
  const { paths: edited, issues, missedCuts } = editPieces(draft.paths, edits)
  if (missedCuts.length > 0) {
    throw new Error(
      `Nothing was changed. The cut of piece ${missedCuts[0]! + 1} must start and end outside of the ink and cross it.`
    )
  }
  const taken = await Promise.all(
    added.map((request) => takePieces(context, request))
  )
  const paths = [...edited, ...taken.flatMap((piece) => piece.paths)]
  const found = [
    ...[...issues].flatMap(([piece, list]) =>
      list.map((issue) => ({ name: `Piece ${piece + 1}`, issue }))
    ),
    ...taken.flatMap((piece, index) =>
      piece.issues.map((issue) => ({
        name: `The pieces of ${added[index]!.from}`,
        issue,
      }))
    ),
  ]
  const problem = found.find(({ issue }) => UNUSABLE.has(issue))
  if (problem || !hasFiniteNodes(paths) || paths.length === 0) {
    throw new Error(
      `Nothing was changed. ${problem ? `${problem.name}: ${ISSUES[problem.issue]}` : 'No outlines would be left.'}`
    )
  }
  checkReach(
    'Nothing was changed. A piece',
    getPathsBounds(paths)!,
    glyphBox,
    unitsPerEm
  )
  if (!canShareLayer(draft.paths, paths)) {
    throw new Error(
      'Nothing was changed. The new pieces use another kind of curves (cubic or quadratic) than the draft.'
    )
  }
  const existing = findCharacter(fontData, character)
  const glyph = existing && (await loadGlyphs([existing.id]))[existing.id]
  const isChanged = edits.length + added.length > 0
  const pieces = listPieces(paths)
  const closeups = readCloseups(showPoints, pieces)
  const shapes = [{ d: buildPathSvg({ paths }) }]
  const { width } = draft
  const obstacle = draft.isComplete
    ? explainWhyNot(character, fontData, glyph, activeMasterId, paths)
    : 'Some parts are missing or broken. Mend that with draft_glyphs first.'
  const answer = [
    {
      type: 'image' as const,
      mimeType: 'image/png',
      data: await drawGlyphSheet(
        [
          ...(isChanged
            ? [
                {
                  label: `${character} (before)`,
                  width,
                  shapes: [{ d: buildPathSvg({ paths: draft.paths }) }],
                },
              ]
            : []),
          { label: `${character} (draft)`, width, shapes },
          {
            label: `${character} (pieces)`,
            width,
            shapes,
            isPale: true,
            marks: markPieces(pieces),
          },
          ...closeups.map((closeup) => magnify(closeup, pieces, paths, width)),
        ],
        { ...verticalBox, guides: true, size: PICTURE_SIZE, columns: 3 }
      ),
    },
    asText({
      character,
      pieces: describePieces(pieces),
      points:
        closeups.length > 0
          ? closeups.map(({ piece, area }) => ({
              piece,
              points: listPoints(pieces[piece - 1]!, area).map(
                ({ number, x, y, isHandle }) =>
                  `${number}: ${x},${y}${isHandle ? ' handle' : ''}`
              ),
            }))
          : undefined,
      warnings:
        [
          ...found.map(({ name, issue }) => `${name}: ${ISSUES[issue]}`),
          ...(canInterpolate(project, glyph, paths)
            ? []
            : [
                'The contours or points do not match the other masters of this glyph.',
              ]),
        ].join(' ') || undefined,
      canBeSaved: obstacle === null,
      problem: obstacle ?? undefined,
    }),
  ]
  // Last, as nothing may be kept when the assistant only gets an error.
  requireSameProject(project)
  if (isChanged) {
    keepDraft(key, { ...draft, paths, isEdited: true }, kept)
  }
  return answer
}
