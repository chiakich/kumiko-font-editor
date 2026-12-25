import {
  activeLayer,
  getActiveLayerId,
  type PathData,
  type StrokeCut,
  type StrokeNode,
} from '@/domain'
import { keyOfMaster } from '@/features/editor/strokes/fontWeight'
import {
  finishDrawing,
  useStrokeState,
} from '@/features/editor/strokes/strokeState'
import type { Point } from '@/lib/curves/bezier'
import { getBrushFlatChoice } from '@/lib/preferences/brushPreference'
import { getStroke, type Stroke } from '@/lib/strokes/stroke'
import {
  countLinePoints,
  createStroke,
  lengthenStroke,
  suggestWeight,
  type StrokeWeight,
} from '@/lib/strokes/strokeDefaults'
import { useStore } from '@/store'

const getLayer = (glyphId: string) => {
  const glyph = useStore.getState().fontData?.glyphs[glyphId]
  return glyph
    ? { layer: activeLayer(glyph), id: getActiveLayerId(glyph) }
    : null
}

export const getPaths = (glyphId: string): PathData[] =>
  getLayer(glyphId)?.layer.paths ?? []

let suggested: {
  of: Parameters<typeof suggestWeight>
  weight: StrokeWeight
} | null = null

// The brush asks for each frame, and measuring takes long.
const getUsualWeight = (glyphId: string) => {
  const { fontWeights } = useStrokeState.getState()
  const { activeMasterId, fontData } = useStore.getState()
  const of: Parameters<typeof suggestWeight> = [
    getPaths(glyphId),
    fontData?.unitsPerEm ?? 1000,
    fontWeights?.[keyOfMaster(activeMasterId)] ?? null,
  ]
  if (!suggested || suggested.of.some((item, index) => item !== of[index])) {
    suggested = { of, weight: suggestWeight(...of) }
  }
  return suggested.weight
}

export const getNextWeight = (glyphId: string) =>
  useStrokeState.getState().next.weight ?? getUsualWeight(glyphId)

export const getNextCut = (): StrokeCut => {
  const { next, fontEnd } = useStrokeState.getState()
  return next.cut ?? (fontEnd === 'round' ? 'round' : 'square')
}

// The uneven strokes of the brush say too little to measure its next one by.
export const getUsualBrushWeight = (glyphId: string) => {
  const { brushed } = useStrokeState.getState()
  return brushed?.glyphId === glyphId ? brushed.usual : getUsualWeight(glyphId)
}

export const getBrushWeight = (glyphId: string) =>
  useStrokeState.getState().next.weight ?? getUsualBrushWeight(glyphId)

export const getIsBrushFlat = () =>
  getBrushFlatChoice() ?? useStrokeState.getState().fontEnd === 'flat'

export const buildNewStroke = (glyphId: string, line: StrokeNode[]): Stroke =>
  createStroke(line, getNextWeight(glyphId), getNextCut())

// Undo, another character or another layer can end it.
export const getDrawing = () => {
  const { drawing } = useStrokeState.getState()
  if (!drawing) return null
  const place = getLayer(drawing.glyphId)
  const path = place?.layer.paths.find(({ id }) => id === drawing.pathId)
  const stroke = path ? getStroke(path) : null
  return place?.id === drawing.layerId && (!drawing.pathId || stroke)
    ? { ...drawing, stroke }
    : null
}

const toNode = ({ x, y }: Point): StrokeNode => ({
  kind: 'oncurve',
  x: Math.round(x),
  y: Math.round(y),
})

export const buildLongerStroke = (point: Point): Stroke | null => {
  const drawing = getDrawing()
  if (!drawing) return null
  const { glyphId, start, stroke } = drawing
  return stroke
    ? lengthenStroke(stroke, toNode(point))
    : buildNewStroke(glyphId, [toNode(start), toNode(point)])
}

export const addDrawnPoint = (glyphId: string, point: Point) => {
  const drawing = getDrawing()
  const place = getLayer(glyphId)
  if (!place) return
  if (drawing?.glyphId !== glyphId) {
    useStrokeState.setState({
      drawing: { glyphId, layerId: place.id, pathId: null, start: point },
    })
    return
  }
  const longer = buildLongerStroke(point)
  if (!longer) return
  if (drawing.pathId) {
    useStore
      .getState()
      .updateStrokes(glyphId, [{ pathId: drawing.pathId, stroke: longer }])
    return
  }
  const pathId = useStore.getState().addStroke(glyphId, longer)
  if (pathId) {
    const { layerId, start } = drawing
    useStrokeState.setState({ drawing: { glyphId, layerId, pathId, start } })
  }
}

// False when the whole stroke has to go.
export const removeDrawnPoint = () => {
  const drawing = getDrawing()
  if (!drawing?.stroke || !drawing.pathId) {
    finishDrawing()
    return true
  }
  const { glyphId, pathId, stroke } = drawing
  if (countLinePoints(stroke.line) < 3) {
    finishDrawing()
    return false
  }
  useStore
    .getState()
    .updateStrokes(glyphId, [
      { pathId, stroke: { ...stroke, line: stroke.line.slice(0, -1) } },
    ])
  return true
}
