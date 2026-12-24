// 路徑和節點繪製圖層

import {
  registerVisualizationLayerDefinition,
  glyphSelector,
} from '@/sceneView/SceneView'
import type { Point, PositionedGlyph, SceneModel } from '@/sceneView/SceneView'
import { getLocalViewBox } from '@/sceneView/localViewBox'
import type { CanvasController } from '@/sceneView/CanvasController'
import {
  hasLocks,
  isContourLocked,
  isPointLocked,
} from '@/lib/glyph/lockedContours'
import { getEditableStrokes } from '@/lib/strokes/shownStrokes'
import { extensionHanStack, isExtensionHan } from '@/design/typography'

function strokeLine(
  context: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number
) {
  context.beginPath()
  context.moveTo(x1, y1)
  context.lineTo(x2, y2)
  context.stroke()
}

// A stroke is changed by its centre line instead, a locked contour not at all.
function listHiddenPoints(positionedGlyph: PositionedGlyph, model: SceneModel) {
  const shown = { ...model, glyph: positionedGlyph }
  const hidden = new Set(
    getEditableStrokes(shown).flatMap(({ firstPoint, pointCount }) =>
      Array.from({ length: pointCount }, (_, index) => firstPoint + index)
    )
  )
  if (hasLocks(shown)) {
    positionedGlyph.pointRefs?.forEach((_, index) => {
      if (isPointLocked(shown, index)) hidden.add(index)
    })
  }
  return hidden
}

function isHandTool(model: SceneModel) {
  return model.activeToolIdentifier === 'hand'
}

// Points that cannot be edited now are not shown.
function hidesPoints(model: SceneModel) {
  return isHandTool(model) || model.activeToolIdentifier === 'tracing'
}

function screenLength(canvasController: CanvasController, value: number) {
  return value / canvasController.magnification
}

function screenArray(canvasController: CanvasController, values: number[]) {
  return values.map((value) => screenLength(canvasController, value))
}

// 編輯路徑填充
registerVisualizationLayerDefinition({
  identifier: 'main.context.path.fill',
  name: 'Context Path Fill',
  selectionFunc: glyphSelector('notediting'),
  zIndex: 450,
  colors: { fillColor: '#080B0D' },
  draw: (
    canvasController: CanvasController,
    positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>
  ) => {
    const context = canvasController.context
    const glyph = positionedGlyph.glyph
    if (!glyph.path) return

    context.fillStyle = parameters.fillColor as string
    for (const component of glyph.components || []) {
      if (component.path2d) {
        context.fill(component.path2d)
      }
    }
    context.fill(glyph.path.toPath2D())
  },
})

registerVisualizationLayerDefinition({
  identifier: 'main.edit.path.fill',
  name: 'Path Fill',
  selectionFunc: glyphSelector('editing'),
  zIndex: 500,
  screenParameters: { strokeWidth: 1 },
  colors: { fillColor: '#080B0D14' },
  colorsDarkMode: { fillColor: '#FFF3' },
  draw: (
    canvasController: CanvasController,
    positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    const context = canvasController.context
    const glyph = positionedGlyph.glyph
    if (!glyph.path) return
    if (model.hideActiveLayer) return

    context.fillStyle = isHandTool(model)
      ? '#080B0D'
      : (parameters.fillColor as string)
    for (const component of glyph.components || []) {
      if (component.path2d) {
        context.fill(component.path2d)
      }
    }
    context.fill(glyph.path.toPath2D())
  },
})

registerVisualizationLayerDefinition({
  identifier: 'main.edit.empty.placeholder',
  name: 'Empty Glyph Placeholder',
  selectionFunc: glyphSelector('all'),
  zIndex: 499,
  colors: { fillColor: 'rgba(102, 112, 100, 0.2)' },
  draw: (
    canvasController: CanvasController,
    positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    if (
      isHandTool(model) ||
      (model.activeToolIdentifier !== 'text' && !positionedGlyph.isEditing) ||
      !positionedGlyph.isEmpty ||
      !positionedGlyph.displayCharacter ||
      (positionedGlyph.isEditing &&
        (model.referencePath || model.tracingImage || model.comparedGlyph))
    ) {
      return
    }

    const context = canvasController.context
    const { displayCharacter: text } = positionedGlyph
    const width = positionedGlyph.glyph.xAdvance
    const family = isExtensionHan(text)
      ? extensionHanStack
      : 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    const setSize = (size: number) => {
      context.font = `${size}px ${family}`
    }
    context.save()
    context.scale(1, -1)
    context.fillStyle = parameters.fillColor as string
    context.textAlign = 'center'
    context.textBaseline = 'alphabetic'
    // As large as the glyph will be, to draw over it.
    const size = model.unitsPerEm ?? 1000
    setSize(size)
    // Glyphs without a character show their name.
    if ([...text].length > 1) {
      setSize(
        size * Math.min(1, (width || size) / context.measureText(text).width)
      )
    }
    context.fillText(text, width / 2, 0)
    context.restore()
  },
})

// 路徑輪廓
registerVisualizationLayerDefinition({
  identifier: 'main.path.stroke',
  name: 'Path Stroke',
  selectionFunc: glyphSelector('editing'),
  zIndex: 500,
  screenParameters: { strokeWidth: 2, lockedWidth: 1 },
  colors: { strokeColor: '#080B0D', lockedColor: '#9AA59A' },
  colorsDarkMode: { strokeColor: '#FFF', lockedColor: '#7C877C' },
  draw: (
    canvasController: CanvasController,
    positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    if (isHandTool(model)) {
      return
    }
    const context = canvasController.context
    const glyph = positionedGlyph.glyph
    if (!glyph.path) return

    context.strokeStyle = parameters.strokeColor as string
    context.lineWidth = screenLength(
      canvasController,
      parameters.strokeWidth as number
    )
    for (const component of glyph.components || []) {
      if (component.path2d) {
        context.stroke(component.path2d)
      }
    }
    const shown = { ...model, glyph: positionedGlyph }
    const { path } = glyph
    if (!hasLocks(shown) || !path.contourToPath2D) {
      context.stroke(path.toPath2D())
      return
    }
    const contours = Array.from({ length: path.numContours }, (_, index) => ({
      outline: path.contourToPath2D!(index),
      isLocked: isContourLocked(shown, index),
    }))
    const strokeAll = (isLocked: boolean) =>
      contours
        .filter((contour) => contour.isLocked === isLocked)
        .forEach(({ outline }) => context.stroke(outline))
    context.save()
    context.strokeStyle = parameters.lockedColor as string
    context.lineWidth = screenLength(
      canvasController,
      parameters.lockedWidth as number
    )
    strokeAll(true)
    context.restore()
    strokeAll(false)
  },
})

registerVisualizationLayerDefinition({
  identifier: 'main.connect-insert.point',
  name: 'Connect/Insert Point',
  selectionFunc: glyphSelector('editing'),
  zIndex: 545,
  screenParameters: {
    connectRadius: 7,
    insertHandlesRadius: 3.5,
    strokeWidth: 2,
  },
  colors: { color: '#25DAF299', closeColor: '#FF604FAA' },
  colorsDarkMode: { color: '#50A0FF80', closeColor: '#fc818199' },
  draw: (
    canvasController: CanvasController,
    _positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    if (isHandTool(model)) {
      return
    }
    const targetPoint = model.pathConnectTargetPoint
    const insertHandles = model.pathInsertHandles
    if (!targetPoint && !insertHandles) {
      return
    }

    const context = canvasController.context
    const color =
      targetPoint?.kind === 'close'
        ? (parameters.closeColor as string)
        : (parameters.color as string)

    context.fillStyle = color
    context.strokeStyle = color
    context.lineWidth = screenLength(
      canvasController,
      parameters.strokeWidth as number
    )
    context.lineCap = 'round'

    if (targetPoint) {
      fillRoundNode(
        context,
        targetPoint,
        screenLength(canvasController, (parameters.connectRadius as number) * 2)
      )
    }
    for (const point of insertHandles?.points || []) {
      fillRoundNode(
        context,
        point,
        screenLength(
          canvasController,
          (parameters.insertHandlesRadius as number) * 2
        )
      )
    }
  },
})

registerVisualizationLayerDefinition({
  identifier: 'main.pen.preview',
  name: 'Pen Preview',
  selectionFunc: glyphSelector('editing'),
  zIndex: 546,
  screenParameters: { strokeWidth: 2, lineDash: [6, 4] },
  colors: { strokeColor: '#00AFC9' },
  colorsDarkMode: { strokeColor: '#81e6d9' },
  draw: (
    canvasController: CanvasController,
    _positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    if (isHandTool(model)) {
      return
    }
    if (!model.penPreviewPath) {
      return
    }

    const context = canvasController.context
    context.strokeStyle = parameters.strokeColor as string
    context.lineWidth = screenLength(
      canvasController,
      parameters.strokeWidth as number
    )
    context.setLineDash(
      screenArray(canvasController, parameters.lineDash as number[])
    )
    context.stroke(model.penPreviewPath)
    context.setLineDash([])
  },
})

registerVisualizationLayerDefinition({
  identifier: 'main.brush.preview',
  name: 'Brush Preview',
  selectionFunc: glyphSelector('editing'),
  zIndex: 546,
  screenParameters: { strokeWidth: 1.5 },
  colors: { strokeColor: '#00AFC9', fillColor: '#25DAF233' },
  colorsDarkMode: { strokeColor: '#81e6d9', fillColor: '#81e6d933' },
  draw: (
    canvasController: CanvasController,
    _positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    if (isHandTool(model) || !model.brushPreviewPath) return

    const context = canvasController.context
    context.fillStyle = parameters.fillColor as string
    context.strokeStyle = parameters.strokeColor as string
    context.lineWidth = screenLength(
      canvasController,
      parameters.strokeWidth as number
    )
    context.fill(model.brushPreviewPath)
    context.stroke(model.brushPreviewPath)
  },
})

registerVisualizationLayerDefinition({
  identifier: 'main.shape.preview',
  name: 'Shape Preview',
  selectionFunc: glyphSelector('editing'),
  zIndex: 546,
  screenParameters: { strokeWidth: 2, lineDash: [8, 5] },
  colors: { strokeColor: '#00AFC9', fillColor: '#25DAF214' },
  draw: (
    canvasController: CanvasController,
    _positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    if (isHandTool(model) || !model.shapePreviewPath) {
      return
    }

    const context = canvasController.context
    context.fillStyle = parameters.fillColor as string
    context.strokeStyle = parameters.strokeColor as string
    context.lineWidth = screenLength(
      canvasController,
      parameters.strokeWidth as number
    )
    context.setLineDash(
      screenArray(canvasController, parameters.lineDash as number[])
    )
    context.fill(model.shapePreviewPath)
    context.stroke(model.shapePreviewPath)
    context.setLineDash([])
  },
})

registerVisualizationLayerDefinition({
  identifier: 'main.component.ghost',
  name: 'Component Ghost Preview',
  selectionFunc: glyphSelector('editing'),
  zIndex: 545,
  screenParameters: { strokeWidth: 1.5, lineDash: [5, 4] },
  colors: {
    fillColor: '#1E88A833',
    strokeColor: '#1E88A8',
    targetBoxColor: '#1E88A866',
    removalFillColor: '#E5484D40',
    removalStrokeColor: '#E5484D',
  },
  colorsDarkMode: {
    fillColor: '#81e6d933',
    strokeColor: '#81e6d9',
    targetBoxColor: '#81e6d966',
    removalFillColor: '#FF636940',
    removalStrokeColor: '#FF6369',
  },
  draw: (
    canvasController: CanvasController,
    _positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    if (
      !model.componentGhostPath &&
      !model.componentRemovalPath &&
      !model.componentTargetBox
    ) {
      return
    }

    const context = canvasController.context
    context.lineWidth = screenLength(
      canvasController,
      parameters.strokeWidth as number
    )
    context.setLineDash(
      screenArray(canvasController, parameters.lineDash as number[])
    )

    if (model.componentTargetBox) {
      const box = model.componentTargetBox
      context.strokeStyle = parameters.targetBoxColor as string
      context.strokeRect(
        box.xMin,
        box.yMin,
        box.xMax - box.xMin,
        box.yMax - box.yMin
      )
    }

    if (model.componentRemovalPath) {
      context.fillStyle = parameters.removalFillColor as string
      context.strokeStyle = parameters.removalStrokeColor as string
      context.fill(model.componentRemovalPath, 'evenodd')
      context.stroke(model.componentRemovalPath)
    }

    if (model.componentGhostPath) {
      context.fillStyle = parameters.fillColor as string
      context.strokeStyle = parameters.strokeColor as string
      context.fill(model.componentGhostPath, 'evenodd')
      context.stroke(model.componentGhostPath)
    }
    context.setLineDash([])
  },
})

registerVisualizationLayerDefinition({
  identifier: 'main.knife.preview',
  name: 'Knife Preview',
  selectionFunc: glyphSelector('editing'),
  zIndex: 546,
  screenParameters: { strokeWidth: 1.5, nodeSize: 7 },
  colors: { strokeColor: '#FF604F', nodeColor: '#F7EB40' },
  draw: (
    canvasController: CanvasController,
    _positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    if (isHandTool(model) || !model.knifeLine) {
      return
    }

    const context = canvasController.context
    context.strokeStyle = parameters.strokeColor as string
    context.lineWidth = screenLength(
      canvasController,
      parameters.strokeWidth as number
    )
    strokeLine(
      context,
      model.knifeLine.x1,
      model.knifeLine.y1,
      model.knifeLine.x2,
      model.knifeLine.y2
    )

    context.fillStyle = parameters.nodeColor as string
    const nodeSize = screenLength(
      canvasController,
      parameters.nodeSize as number
    )
    for (const point of model.knifeLine.intersections) {
      fillRoundNode(context, point, nodeSize)
    }
  },
})

registerVisualizationLayerDefinition({
  identifier: 'main.alignment.guides',
  name: 'Alignment Guides',
  selectionFunc: glyphSelector('editing'),
  zIndex: 547,
  screenParameters: { strokeWidth: 1.25, lineDash: [5, 5] },
  colors: { strokeColor: '#E8D619' },
  colorsDarkMode: { strokeColor: '#f6ad55' },
  draw: (
    canvasController: CanvasController,
    _positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    if (isHandTool(model)) {
      return
    }
    if (!model.alignmentGuides?.length) {
      return
    }

    const context = canvasController.context
    context.strokeStyle = parameters.strokeColor as string
    context.lineWidth = screenLength(
      canvasController,
      parameters.strokeWidth as number
    )
    context.setLineDash(
      screenArray(canvasController, parameters.lineDash as number[])
    )
    for (const guide of model.alignmentGuides) {
      strokeLine(context, guide.x1, guide.y1, guide.x2, guide.y2)
    }
    context.setLineDash([])
  },
})

registerVisualizationLayerDefinition({
  identifier: 'main.selection.transform',
  name: 'Selection Transform Handles',
  selectionFunc: glyphSelector('editing'),
  zIndex: 549,
  screenParameters: { strokeWidth: 1, handleSize: 8, lineDash: [6, 4] },
  colors: { strokeColor: '#9CA3AF', handleFill: '#F8F8F8' },
  draw: (
    canvasController: CanvasController,
    _positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    if (isHandTool(model) || !model.selectionTransformBounds) {
      return
    }

    const { xMin, yMin, xMax, yMax, handles } = model.selectionTransformBounds
    const context = canvasController.context
    const handleSize = screenLength(
      canvasController,
      parameters.handleSize as number
    )

    context.strokeStyle = parameters.strokeColor as string
    context.fillStyle = parameters.handleFill as string
    context.lineWidth = screenLength(
      canvasController,
      parameters.strokeWidth as number
    )
    context.setLineDash(
      screenArray(canvasController, parameters.lineDash as number[])
    )
    context.strokeRect(xMin, yMin, xMax - xMin, yMax - yMin)
    context.setLineDash([])

    for (const handle of handles) {
      context.fillRect(
        handle.x - handleSize / 2,
        handle.y - handleSize / 2,
        handleSize,
        handleSize
      )
      context.strokeRect(
        handle.x - handleSize / 2,
        handle.y - handleSize / 2,
        handleSize,
        handleSize
      )
    }
  },
})

registerVisualizationLayerDefinition({
  identifier: 'main.text.cursor',
  name: 'Text Cursor',
  selectionFunc: (visContext) => {
    const glyphs = visContext.glyphsBySelectionMode.all || []
    return glyphs.length > 0 ? [glyphs[0]] : []
  },
  zIndex: 548,
  screenParameters: { strokeWidth: 2 },
  colors: { strokeColor: '#00AFC9' },
  draw: (
    canvasController: CanvasController,
    _positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    const { textCursor, columnCursor } = model
    if (
      model.activeToolIdentifier !== 'text' ||
      (!textCursor && !columnCursor)
    ) {
      return
    }

    const context = canvasController.context
    context.strokeStyle = parameters.strokeColor as string
    context.lineWidth = screenLength(
      canvasController,
      parameters.strokeWidth as number
    )
    if (columnCursor) {
      const { y, xMin, xMax } = columnCursor
      strokeLine(context, xMin, y, xMax, y)
    }
    if (!textCursor) return
    strokeLine(
      context,
      textCursor.x,
      textCursor.yMin,
      textCursor.x,
      textCursor.yMax
    )
  },
})

registerVisualizationLayerDefinition({
  identifier: 'main.selected.segments',
  name: 'Selected Segments',
  selectionFunc: glyphSelector('editing'),
  zIndex: 540,
  screenParameters: { strokeWidth: 4 },
  colors: {
    selectedColor: '#F7EB40',
    hoveredColor: '#25DAF2',
  },
  colorsDarkMode: {
    selectedColor: '#90cdf4',
    hoveredColor: '#90cdf4',
  },
  draw: (
    canvasController: CanvasController,
    positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    if (isHandTool(model)) {
      return
    }
    const context = canvasController.context
    const glyph = positionedGlyph.glyph
    if (!glyph.path?.iterContourSegments) return

    const selectedSegmentKey = model.selectedPathHit?.segment.key
    const selectedPointIndices = expandSelectionForDisplay(
      glyph.path,
      new Set(parseSelection(model.selection || new Set()))
    )

    context.lineCap = 'round'
    context.lineJoin = 'round'
    context.lineWidth = screenLength(
      canvasController,
      parameters.strokeWidth as number
    )

    for (
      let contourIndex = 0;
      contourIndex < glyph.path.numContours;
      contourIndex += 1
    ) {
      for (const segment of glyph.path.iterContourSegments(contourIndex)) {
        const segmentKey = `${contourIndex}:${segment.pointIndices.join('-')}`
        const isSelected =
          selectedSegmentKey === segmentKey ||
          segment.pointIndices.every((index) => selectedPointIndices.has(index))
        if (!isSelected) {
          continue
        }
        context.strokeStyle = parameters.selectedColor as string
        strokeSegment(context, segment.points)
      }
    }
  },
})

// 控制杆 (Bezier handles)
registerVisualizationLayerDefinition({
  identifier: 'main.handles',
  name: 'Bezier Handles',
  selectionFunc: glyphSelector('editing'),
  zIndex: 500,
  screenParameters: { strokeWidth: 1 },
  colors: { color: '#BFC7BA' },
  colorsDarkMode: { color: '#777' },
  draw: (
    canvasController: CanvasController,
    positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    if (hidesPoints(model)) {
      return
    }
    const context = canvasController.context
    const glyph = positionedGlyph.glyph
    if (!glyph.path?.iterHandles) return

    context.lineWidth = screenLength(
      canvasController,
      parameters.strokeWidth as number
    )
    const selectedPointIndices = expandSelectionForDisplay(
      glyph.path,
      new Set(parseSelection(model.selection || new Set()))
    )
    const hoveredPointIndices = new Set(
      parseSelection(model.hoverSelection || new Set())
    )

    const selectedPlaces = listPlaces(glyph.path, selectedPointIndices)
    const hoveredPlaces = listPlaces(glyph.path, hoveredPointIndices)
    const hiddenPlaces = listPlaces(
      glyph.path,
      listHiddenPoints(positionedGlyph, model)
    )
    for (const [pt1, pt2] of glyph.path.iterHandles()) {
      if (hiddenPlaces.has(placeKey(pt1)) && hiddenPlaces.has(placeKey(pt2))) {
        continue
      }
      const isAt = (places: Set<string>) =>
        places.size > 0 &&
        (places.has(placeKey(pt1)) || places.has(placeKey(pt2)))
      context.strokeStyle = isAt(selectedPlaces)
        ? '#F7EB40'
        : isAt(hoveredPlaces)
          ? '#25DAF2'
          : (parameters.color as string)
      strokeLine(context, pt1.x, pt1.y, pt2.x, pt2.y)
    }
  },
})

// 節點
registerVisualizationLayerDefinition({
  identifier: 'main.nodes',
  name: 'Nodes',
  selectionFunc: glyphSelector('editing'),
  zIndex: 500,
  screenParameters: { cornerSize: 8, smoothSize: 8, handleSize: 6.5 },
  colors: { color: '#BFC7BA' },
  colorsDarkMode: { color: '#BBB' },
  draw: (
    canvasController: CanvasController,
    positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    if (hidesPoints(model)) {
      return
    }
    const context = canvasController.context
    const glyph = positionedGlyph.glyph
    if (!glyph.path?.iterPoints) return

    const cornerSize = screenLength(
      canvasController,
      parameters.cornerSize as number
    )
    const smoothSize = screenLength(
      canvasController,
      parameters.smoothSize as number
    )
    const handleSize = screenLength(
      canvasController,
      parameters.handleSize as number
    )

    const hiddenPoints = listHiddenPoints(positionedGlyph, model)
    context.fillStyle = parameters.color as string
    for (const pt of glyph.path.iterPoints()) {
      if (hiddenPoints.has(pt.index)) continue
      fillNode(context, pt, cornerSize, smoothSize, handleSize)
    }
  },
})

// 選中的節點
registerVisualizationLayerDefinition({
  identifier: 'main.selected.nodes',
  name: 'Selected Nodes',
  selectionFunc: glyphSelector('editing'),
  zIndex: 600,
  screenParameters: {
    cornerSize: 8,
    smoothSize: 8,
    handleSize: 6.5,
    strokeWidth: 1,
    hoverStrokeOffset: 4,
    underlayOffset: 2,
  },
  colors: {
    hoveredColor: '#25DAF2',
    selectedColor: '#080B0D',
    underColor: '#F7EB40',
  },
  colorsDarkMode: {
    hoveredColor: '#BBB',
    selectedColor: '#FFF',
    underColor: '#0008',
  },
  draw: (
    canvasController: CanvasController,
    positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    if (isHandTool(model)) {
      return
    }
    const context = canvasController.context
    const glyph = positionedGlyph.glyph
    if (!glyph.path?.iterPoints) return

    const cornerSize = screenLength(
      canvasController,
      parameters.cornerSize as number
    )
    const smoothSize = screenLength(
      canvasController,
      parameters.smoothSize as number
    )
    const handleSize = screenLength(
      canvasController,
      parameters.handleSize as number
    )
    const underlayOffset = screenLength(
      canvasController,
      parameters.underlayOffset as number
    )

    const hiddenPoints = listHiddenPoints(positionedGlyph, model)
    const selectedPointIndices = Array.from(
      expandSelectionForDisplay(
        glyph.path,
        new Set(parseSelection(model.selection || new Set()))
      )
    ).filter((index) => !hiddenPoints.has(index))
    const hoveredPointIndices = parseSelection(
      model.hoverSelection || new Set()
    ).filter((index) => !hiddenPoints.has(index))

    // Draw underlay (white background)
    context.fillStyle = parameters.underColor as string
    for (const idx of selectedPointIndices) {
      const pt = getPointByIndex(glyph.path, idx)
      if (pt) {
        fillNode(
          context,
          pt,
          cornerSize + underlayOffset,
          smoothSize + underlayOffset,
          handleSize + underlayOffset
        )
      }
    }

    // Draw selected nodes
    context.fillStyle = parameters.selectedColor as string
    for (const idx of selectedPointIndices) {
      const pt = getPointByIndex(glyph.path, idx)
      if (pt) {
        fillNode(context, pt, cornerSize, smoothSize, handleSize)
      }
    }

    // Draw hovered nodes
    context.fillStyle = parameters.hoveredColor as string
    for (const idx of hoveredPointIndices) {
      if (selectedPointIndices.includes(idx)) {
        continue
      }
      const pt = getPointByIndex(glyph.path, idx)
      if (pt) {
        fillNode(context, pt, cornerSize, smoothSize, handleSize)
      }
    }
  },
})

registerVisualizationLayerDefinition({
  identifier: 'main.start.direction.nodes',
  name: 'Path Start Direction Nodes',
  selectionFunc: glyphSelector('editing'),
  zIndex: 650,
  screenParameters: { arrowSize: 15, underlayOffset: 3 },
  colors: { color: '#16A34A', underColor: '#FFFFFF' },
  colorsDarkMode: { color: '#22C55E', underColor: '#0008' },
  draw: (
    canvasController: CanvasController,
    positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    if (hidesPoints(model)) {
      return
    }
    const context = canvasController.context
    const glyph = positionedGlyph.glyph
    if (!glyph.path?.getPoint) return

    const arrowSize = screenLength(
      canvasController,
      parameters.arrowSize as number
    )
    const underlayOffset = screenLength(
      canvasController,
      parameters.underlayOffset as number
    )
    const hiddenPoints = listHiddenPoints(positionedGlyph, model)
    const startDirections = [...buildStartDirectionByIndex(glyph.path)].filter(
      ([index]) => !hiddenPoints.has(index)
    )

    context.fillStyle = parameters.underColor as string
    for (const [startIndex, directionPoint] of startDirections) {
      const startPoint = glyph.path.getPoint(startIndex)
      if (startPoint) {
        fillStartDirectionNode(
          context,
          startPoint,
          directionPoint,
          arrowSize + underlayOffset
        )
      }
    }

    context.fillStyle = parameters.color as string
    for (const [startIndex, directionPoint] of startDirections) {
      const startPoint = glyph.path.getPoint(startIndex)
      if (startPoint) {
        fillStartDirectionNode(context, startPoint, directionPoint, arrowSize)
      }
    }
  },
})

// 游標十字線
registerVisualizationLayerDefinition({
  identifier: 'main.crosshair',
  name: 'Crosshair',
  selectionFunc: glyphSelector('editing'),
  userSwitchable: true,
  defaultOn: false,
  zIndex: 700,
  screenParameters: { strokeWidth: 1, lineDash: [4, 4] },
  colors: { strokeColor: '#E8D619AA' },
  colorsDarkMode: { strokeColor: '#AAA8' },
  draw: (
    canvasController: CanvasController,
    positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel,
    controller: CanvasController
  ) => {
    if (isHandTool(model)) {
      return
    }
    if (model.initialClickedPointIndex === undefined) return

    const glyph = positionedGlyph.glyph
    const pt = getPointByIndex(glyph.path, model.initialClickedPointIndex)
    if (!pt) return

    const context = canvasController.context
    context.strokeStyle = parameters.strokeColor as string
    context.lineWidth = screenLength(
      canvasController,
      parameters.strokeWidth as number
    )
    context.setLineDash(
      screenArray(canvasController, parameters.lineDash as number[])
    )

    const { xMin, yMin, xMax, yMax } = getLocalViewBox(
      controller,
      positionedGlyph
    )

    strokeLine(context, pt.x, yMin, pt.x, yMax)
    strokeLine(context, xMin, pt.y, xMax, pt.y)

    context.setLineDash([])
  },
})

registerVisualizationLayerDefinition({
  identifier: 'main.selection.rect',
  name: 'Selection Rect',
  selectionFunc: glyphSelector('editing'),
  zIndex: 800,
  screenParameters: { strokeWidth: 1 },
  colors: { strokeColor: '#00AFC9', fillColor: '#25DAF22E' },
  colorsDarkMode: { strokeColor: '#90cdf4', fillColor: '#90cdf433' },
  draw: (
    canvasController: CanvasController,
    _positionedGlyph: PositionedGlyph,
    parameters: Record<string, number | number[] | string>,
    model: SceneModel
  ) => {
    if (
      isHandTool(model) ||
      !model.selectionRect ||
      model.selectionRect.owner !== 'pointer' ||
      model.activeToolIdentifier !== 'pointer'
    ) {
      return
    }
    const rect = model.selectionRect
    const context = canvasController.context
    context.lineWidth = screenLength(
      canvasController,
      parameters.strokeWidth as number
    )
    context.strokeStyle = parameters.strokeColor as string
    context.fillStyle = parameters.fillColor as string
    context.beginPath()
    context.rect(
      rect.xMin,
      rect.yMin,
      rect.xMax - rect.xMin,
      rect.yMax - rect.yMin
    )
    context.fill()
    context.stroke()
  },
})

// Helper functions

function fillNode(
  context: CanvasRenderingContext2D,
  pt: Point,
  cornerSize: number,
  smoothSize: number,
  handleSize: number
) {
  const size =
    pt.type === 'onCurve' ? (pt.smooth ? smoothSize : cornerSize) : handleSize

  context.beginPath()

  if (pt.type === 'onCurve') {
    if (pt.smooth) {
      // Circle for smooth on-curve points
      context.arc(pt.x, pt.y, size / 2, 0, Math.PI * 2)
    } else {
      // Square for corner on-curve points
      context.rect(pt.x - size / 2, pt.y - size / 2, size, size)
    }
  } else {
    // Diamond for off-curve points
    context.moveTo(pt.x, pt.y - size / 2)
    context.lineTo(pt.x + size / 2, pt.y)
    context.lineTo(pt.x, pt.y + size / 2)
    context.lineTo(pt.x - size / 2, pt.y)
    context.closePath()
  }

  context.fill()
}

function fillStartDirectionNode(
  context: CanvasRenderingContext2D,
  pt: Point,
  directionPoint: Point,
  size: number
) {
  const dx = directionPoint.x - pt.x
  const dy = directionPoint.y - pt.y
  const length = Math.hypot(dx, dy) || 1
  const ux = dx / length
  const uy = dy / length
  const px = -uy
  const py = ux
  const tipDistance = size * 0.62
  const baseDistance = size * 0.38
  const halfBase = size * 0.48

  context.beginPath()
  context.moveTo(pt.x + ux * tipDistance, pt.y + uy * tipDistance)
  context.lineTo(
    pt.x - ux * baseDistance + px * halfBase,
    pt.y - uy * baseDistance + py * halfBase
  )
  context.lineTo(
    pt.x - ux * baseDistance - px * halfBase,
    pt.y - uy * baseDistance - py * halfBase
  )
  context.closePath()
  context.fill()
}

function fillRoundNode(
  context: CanvasRenderingContext2D,
  pt: { x: number; y: number },
  size: number
) {
  context.beginPath()
  context.arc(pt.x, pt.y, size / 2, 0, Math.PI * 2)
  context.fill()
}

function strokeSegment(context: CanvasRenderingContext2D, points: Point[]) {
  if (points.length < 2) {
    return
  }

  context.beginPath()
  context.moveTo(points[0].x, points[0].y)
  if (points.length === 2) {
    context.lineTo(points[1].x, points[1].y)
  } else if (points.length === 3) {
    context.quadraticCurveTo(points[1].x, points[1].y, points[2].x, points[2].y)
  } else if (points.length >= 4) {
    context.bezierCurveTo(
      points[1].x,
      points[1].y,
      points[2].x,
      points[2].y,
      points[3].x,
      points[3].y
    )
  }
  context.stroke()
}

function parseSelection(selection: Set<string>): number[] {
  const indices: number[] = []
  for (const item of selection) {
    const match = item.match(/^point\/(\d+)$/)
    if (match) {
      indices.push(parseInt(match[1], 10))
    }
  }
  return indices
}

function getPointByIndex(
  path: { getPoint?(index: number): Point },
  index: number
): Point | null {
  const point = path.getPoint?.(index)
  return point && Number.isFinite(point.x) ? point : null
}

function buildStartDirectionByIndex(path: {
  getPoint?(index: number): Point
  contourInfo?: Array<{ endPoint: number; isClosed?: boolean }>
}) {
  const directions = new Map<number, Point>()
  if (!path.getPoint || !path.contourInfo?.length) {
    return directions
  }

  let start = 0
  for (const contour of path.contourInfo) {
    const startPoint = path.getPoint(start)
    if (startPoint?.type === 'onCurve') {
      const directionPoint = findNextDistinctPoint(
        path,
        start,
        contour.endPoint
      )
      if (directionPoint) {
        directions.set(start, directionPoint)
      }
    }
    start = contour.endPoint + 1
  }

  return directions
}

function findNextDistinctPoint(
  path: { getPoint?(index: number): Point },
  startIndex: number,
  endIndex: number
) {
  const startPoint = path.getPoint?.(startIndex)
  if (!startPoint) {
    return null
  }

  for (let index = startIndex + 1; index <= endIndex; index += 1) {
    const point = path.getPoint?.(index)
    if (!point) {
      continue
    }

    if (point.x !== startPoint.x || point.y !== startPoint.y) {
      return point
    }
  }

  return null
}

const placeKey = ({ x, y }: Point) => `${x},${y}`

function listPlaces(
  path: { iterPoints?(): Generator<Point & { index: number }, void> },
  indices: Set<number>
): Set<string> {
  const places = new Set<string>()
  if (indices.size === 0 || !path.iterPoints) return places
  for (const point of path.iterPoints()) {
    if (indices.has(point.index)) places.add(placeKey(point))
  }
  return places
}

function expandSelectionForDisplay(
  path: {
    getPoint?(index: number): Point
    contourInfo?: Array<{ endPoint: number; isClosed?: boolean }>
  },
  selection: Set<number>
): Set<number> {
  if (!path.getPoint || !path.contourInfo?.length) {
    return selection
  }

  const expanded = new Set(selection)
  for (const index of selection) {
    const point = path.getPoint(index)
    if (!point || point.type !== 'onCurve') {
      continue
    }
    for (const attachedIndex of findAttachedHandleIndices(path, index)) {
      expanded.add(attachedIndex)
    }
  }
  return expanded
}

function findAttachedHandleIndices(
  path: {
    getPoint?(index: number): Point
    contourInfo?: Array<{ endPoint: number; isClosed?: boolean }>
  },
  pointIndex: number
): number[] {
  if (!path.getPoint || !path.contourInfo?.length) {
    return []
  }

  const contourBounds = findContourBounds(path.contourInfo, pointIndex)
  if (!contourBounds) {
    return []
  }

  const attached = new Set<number>()
  collectHandleRun(path, pointIndex, -1, contourBounds, attached)
  collectHandleRun(path, pointIndex, 1, contourBounds, attached)
  return [...attached]
}

function collectHandleRun(
  path: { getPoint?(index: number): Point },
  startIndex: number,
  direction: -1 | 1,
  contourBounds: { start: number; end: number; isClosed: boolean },
  attached: Set<number>
) {
  if (!path.getPoint) {
    return
  }

  let currentIndex = startIndex
  while (true) {
    currentIndex += direction
    if (
      currentIndex < contourBounds.start ||
      currentIndex > contourBounds.end
    ) {
      if (!contourBounds.isClosed) {
        return
      }
      currentIndex = direction > 0 ? contourBounds.start : contourBounds.end
    }

    if (currentIndex === startIndex) {
      return
    }

    const point = path.getPoint(currentIndex)
    if (!point || point.type === 'onCurve') {
      return
    }

    attached.add(currentIndex)
  }
}

function findContourBounds(
  contourInfo: Array<{ endPoint: number; isClosed?: boolean }>,
  pointIndex: number
): { start: number; end: number; isClosed: boolean } | null {
  let start = 0
  for (const contour of contourInfo) {
    if (pointIndex <= contour.endPoint) {
      return {
        start,
        end: contour.endPoint,
        isClosed: contour.isClosed ?? true,
      }
    }
    start = contour.endPoint + 1
  }
  return null
}
