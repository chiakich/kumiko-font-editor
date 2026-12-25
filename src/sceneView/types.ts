// Plain data shapes shared by the scene view, the controller, and the layers.

import type { GuidelineRef } from '@/domain'
import type { GapMark } from '@/lib/spacing/gapSnap'
import type { ShownStroke } from '@/lib/strokes/shownStrokes'

export interface SceneModel {
  glyph?: PositionedGlyph
  glyphs?: PositionedGlyph[]
  unitsPerEm?: number
  lineMetricsHorizontalLayout?: Record<
    string,
    {
      value: number
      zone?: number
    }
  >
  selection?: Set<string>
  hoverSelection?: Set<string>
  selectionRect?: {
    xMin: number
    yMin: number
    xMax: number
    yMax: number
    owner?: 'pointer'
  }
  hoverPathHit?: PathHitInfo
  selectedPathHit?: PathHitInfo
  activeToolIdentifier?: string
  pathConnectTargetPoint?: {
    x: number
    y: number
    kind?: 'insert' | 'close' | 'connect'
  }
  pathInsertHandles?: { points: Array<{ x: number; y: number }> }
  penPreviewPath?: Path2D
  // The point of the selected centre line that keys act on.
  activeStrokePoint?: { pathId: string; index: number } | null
  strokeLabel?: { text: string; x: number; y: number }
  shapePreviewPath?: Path2D
  brushPreviewPath?: Path2D
  // Read again for each frame, so it follows the pointer and the view.
  brushNib?: () => BrushNib | null
  // Translucent preview of a component about to be inserted (glyph-local).
  componentGhostPath?: Path2D
  // Outlines a part replacement would remove (glyph-local).
  componentRemovalPath?: Path2D
  // Destination region of the component being searched (glyph-local).
  componentTargetBox?: {
    xMin: number
    yMin: number
    xMax: number
    yMax: number
  }
  knifeLine?: {
    x1: number
    y1: number
    x2: number
    y2: number
    intersections: Array<{ x: number; y: number }>
  }
  alignmentGuides?: Array<{ x1: number; y1: number; x2: number; y2: number }>
  // White that is equal while a stroke is dragged.
  gapMarks?: GapMark[]
  selectedGuideline?: GuidelineRef | null
  hoveredGuideline?: GuidelineRef | null
  // Where a guide is shown while it is dragged.
  draggedGuideline?: GuidelineRef & { x: number; y: number }
  // Of a mouse or pen over the canvas (page coordinates).
  pointer?: { x: number; y: number } | null
  ruler?: Ruler
  // Read again for each frame, so it follows the outline and the view.
  measure?: () => Measurement | null
  selectionTransformBounds?: {
    xMin: number
    yMin: number
    xMax: number
    yMax: number
    handles: Array<{
      id: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
      x: number
      y: number
    }>
  }
  // Contours being turned, in the glyph's own coordinates.
  turning?: {
    pivot: { x: number; y: number }
    pointer: { x: number; y: number }
    label: string
  }
  // Single reference-font character rendered behind the editing glyph
  // (glyph-local, font units). See lib/referenceFont.
  referencePath?: Path2D
  referenceFillColor?: string
  // The edited character in the system font, to draw over.
  template?: { isFaint: boolean }
  // Another character of the font, moved by x and y (glyph-local, font units).
  comparedGlyph?: { fills: Path2D[]; outline: Path2D; x: number; y: number }
  // Drawing to trace, placed in the editing glyph (glyph-local, font units).
  tracingImage?: {
    picture: CanvasImageSource
    box: { x: number; y: number; width: number; height: number }
    opacity: number
    isAdjusting: boolean
  }
  // Non-active glyph layers shown faintly behind the editing layer.
  backdropPaths?: Path2D[]
  // When true, the active layer's outline fill is not drawn.
  hideActiveLayer?: boolean
  textCursor?: { x: number; yMin: number; yMax: number }
  // The same in a column.
  columnCursor?: { y: number; xMin: number; xMax: number }
  // What the canvas calls the room above and below a character.
  cellLabels?: { top: string; bottom: string }
  activeCellSide?: 'top' | 'bottom' | null
  initialClickedPointIndex?: number
  canEdit?: boolean
  // Contours of the editing glyph that are only looked at.
  lockedPathIds?: ReadonlySet<string>
  // Per-side distribution bands of the font population (glyph-local units).
  structureGuide?: StructureGuideModel
}

// What the ruler tool is asked for (glyph-local, font units).
export interface Ruler {
  // Where a finger was put, which cannot hover.
  touched: { x: number; y: number; glyphId?: string } | null
  // Drawn by hand, through the point and on in both ways.
  line: { x: number; y: number; way: { x: number; y: number } } | null
}

export interface NibSize {
  width: number
  height: number
}

// How thick the brush draws (glyph-local, font units).
export interface BrushNib {
  x: number
  y: number
  full: NibSize
  // What a light touch gives, where that is another size.
  light: NibSize | null
  // While its size is changed.
  text: string | null
}

export interface Measurement {
  lines: Array<{
    start: { x: number; y: number }
    end: { x: number; y: number }
    text?: string
  }>
  note: {
    text: string
    isOff: boolean
    x: number
    y: number
    // A finger covers what is beside it.
    isAbove: boolean
  } | null
}

export interface StructureGuideSide {
  bearing: number
  isFraming: boolean
  band: { p10: number; p90: number; mode: number } | null
}

export interface StructureGuideModel {
  advance: number
  bodyTop: number
  bodyBottom: number
  sides: Record<'left' | 'right' | 'top' | 'bottom', StructureGuideSide>
}

export interface PathHitInfo {
  segment: {
    points: { x: number; y: number }[]
    pointIndices: number[]
    type?: 'line' | 'quad' | 'cubic' | 'quadBlob'
    contourIndex?: number
    key?: string
  }
  x: number
  y: number
}

export interface PositionedGlyph {
  glyph: GlyphData
  glyphId?: string
  layerId?: string
  displayCharacter?: string | null
  x: number
  y: number
  pointRefs?: Array<{ pathId: string; nodeId: string }>
  strokes?: ShownStroke[]
  // What the shown outline would take the place of.
  before?: GlyphData['path']
  isEditing?: boolean
  isEmpty?: boolean
  isHovered?: boolean
  isSelected?: boolean
  sourceGlyphIds?: string[]
  sourceStartIndex?: number
  sourceLength?: number
  // Only in a column.
  vertical?: VerticalCell
}

export interface VerticalCell {
  // Glyph-local; the cell reaches down from its top.
  top: number
  height: number
  unitsPerEm: number
  kerningWithPrevious: number
  // The ink of the components, which nothing on the canvas changes.
  componentsExtent?: { yMin: number; yMax: number } | null
}

export interface GlyphData {
  path: {
    iterPoints(): Generator<Point & { index: number }, void>
    iterHandles(): Generator<[Point, Point], void>
    iterContours(): Generator<{ points: Point[]; isClosed: boolean }, void>
    iterContourSegments?(contourIndex: number): Generator<
      {
        points: Point[]
        pointIndices: number[]
        type?: 'line' | 'quad' | 'cubic' | 'quadBlob'
      },
      void
    >
    appendUnpackedContour?(contour: {
      points: Point[]
      isClosed: boolean
    }): void
    setPoint?(index: number, point: Point): void
    getPoint?(index: number): Point
    contourToPath2D?(contourIndex: number): Path2D
    contourInfo?: Array<{ endPoint: number; isClosed?: boolean }>
    pointTypes?: Uint8Array
    coordinates?: Float64Array
    toPath2D(): Path2D
    getControlBounds():
      | { xMin: number; yMin: number; xMax: number; yMax: number }
      | undefined
    numContours: number
  }
  components?: ComponentData[]
  guidelines?: GuidelineData[]
  xAdvance: number
  metrics?: {
    lsb: number
    rsb: number
    width: number
  }
  inkBounds?: {
    xMin: number
    xMax: number
  }
  kerningWithPrevious?: number
  previousAdvanceEndX?: number
  flattenedPath2d?: Path2D
  closedContoursPath2d?: Path2D
  componentsPath?: {
    iterPoints(): Generator<Point, void>
    iterHandles(): Generator<[Point, Point], void>
  }
}

export interface Point {
  x: number
  y: number
  type?: 'onCurve' | 'offCurveQuad' | 'offCurveCubic'
  smooth?: boolean
}

export interface ComponentData {
  name: string
  transformation: {
    translateX: number
    translateY: number
    scaleX?: number
    scaleY?: number
    rotation?: number
  }
  path2d?: Path2D
}

export interface GuidelineData extends GuidelineRef {
  x: number
  y: number
  angle: number
  locked?: boolean
  name?: string
}
