import type { GlyphData } from '@/domain'
import { readEditedOutline } from '@/features/editor/compare/shownOutline'
import { createDragReader } from '@/features/editor/measure/dragMeasurement'
import {
  readFontThickness,
  updateFontThickness,
} from '@/features/editor/measure/fontThickness'
import { createPace } from '@/features/editor/measure/pace'
import type { SceneController } from '@/features/editor/tools/SceneController'
import {
  findSourceIdAtLocation,
  isInterpolatedGlyphLocation,
} from '@/font/designspaceLocation'
import { packPaths } from '@/font/packPaths'
import i18n from '@/i18n'
import { isCjkCharacter } from '@/lib/glyph/glyphRelations'
import { getGlyphUnicodeChar } from '@/lib/glyph/glyphUnicode'
import type { Point } from '@/lib/curves/bezier'
import {
  crossInk,
  move,
  readInk,
  type Ink,
  type Shape,
} from '@/lib/measure/ink'
import {
  measureGaps,
  measureThickness,
  type Frame,
  type StrokeThickness,
} from '@/lib/measure/measureInk'
import { judgeThickness } from '@/lib/measure/usualThickness'
import { whenIdle } from '@/lib/whenIdle'
import type { Measurement } from '@/sceneView'
import { useStore } from '@/store'

const WAY_TEXT = { level: 'measureLevel', upright: 'measureUpright' } as const
const JUDGED_TEXT = { thin: 'measureThin', thick: 'measureThick' } as const

const round = (value: number) => String(Math.round(value))

// Undefined where no master says what is usual.
export const findMaster = (glyph: GlyphData | undefined, layerId?: string) => {
  const { activeMasterId, editLocation, fontData } = useStore.getState()
  if (
    !isCjkCharacter(getGlyphUnicodeChar(glyph)) ||
    isInterpolatedGlyphLocation(fontData, glyph, editLocation) ||
    glyph?.layers?.[layerId ?? '']?.braceLocation
  ) {
    return undefined
  }
  return (
    findSourceIdAtLocation(fontData, editLocation, activeMasterId) ??
    activeMasterId
  )
}

const describe = (
  ink: Ink,
  stroke: StrokeThickness,
  masterId: string | null | undefined
) => {
  const { size, way } = stroke
  if (!way) return { text: round(size), isOff: false }
  const text = i18n.t(`editor.${WAY_TEXT[way]}`, { size: round(size) })
  const usual = masterId === undefined ? null : readFontThickness(masterId)
  if (!usual?.[way]) return { text, isOff: false }
  const judged = judgeThickness(ink, stroke, usual)
  return {
    text: i18n.t(`editor.${judged ? JUDGED_TEXT[judged] : 'measureUsual'}`, {
      size: text,
      usual: round(usual[way]),
    }),
    isOff: judged !== null,
  }
}

const createComponentReader = () => {
  let inputs: unknown[] = []
  let shapes: Shape[] = []
  return (glyph: GlyphData | undefined): Shape[] => {
    const { activeMasterId, editLocation, fontData, selectedLayerId } =
      useStore.getState()
    const next = [
      glyph,
      fontData?.glyphs,
      activeMasterId,
      editLocation,
      selectedLayerId,
    ]
    if (next.some((input, index) => input !== inputs[index])) {
      inputs = next
      const outline =
        fontData &&
        glyph &&
        readEditedOutline(fontData, glyph, {
          activeMasterId,
          editLocation,
          selectedLayerId,
        })
      shapes = outline?.shapes.slice(1).map(packPaths) ?? []
    }
    return shapes
  }
}

const measurePoint = (
  ink: Ink,
  point: Point,
  frame: Frame,
  isAbove: boolean,
  masterId: string | null | undefined
): Measurement | null => {
  const stroke = measureThickness(ink, point)
  if (stroke) {
    return {
      lines: [stroke],
      note: { ...describe(ink, stroke, masterId), ...point, isAbove },
    }
  }
  const { level, upright } = measureGaps(ink, point, frame)
  const text = [
    level && `↔ ${round(level.size)}`,
    upright && `↕ ${round(upright.size)}`,
  ].filter(Boolean)
  return text.length > 0
    ? {
        lines: [level, upright].filter((gap) => gap !== null),
        note: { text: text.join('   '), isOff: false, ...point, isAbove },
      }
    : null
}

// Where a line enters and leaves the character.
const clipToFrame = (base: Point, way: Point, { advance, cell }: Frame) => {
  let from = -Infinity
  let to = Infinity
  const clip = (start: number, step: number, low: number, high: number) => {
    if (Math.abs(step) < 1e-6) return
    const ends = [(low - start) / step, (high - start) / step]
    from = Math.max(from, Math.min(...ends))
    to = Math.min(to, Math.max(...ends))
  }
  clip(base.x, way.x, 0, advance)
  if (cell) clip(base.y, way.y, cell.top - cell.height, cell.top)
  return { from, to }
}

// Every piece of ink and of white on a line across the character.
const measureLine = (
  ink: Ink,
  base: Point,
  way: Point,
  frame: Frame
): Measurement => {
  const stops = crossInk(ink, base, way).flatMap(({ start, end }) => [
    start,
    end,
  ])
  const { from, to } = clipToFrame(base, way, frame)
  const placeOf = (point: Point) =>
    (point.x - base.x) * way.x + (point.y - base.y) * way.y
  if (stops.length > 0) {
    if (Number.isFinite(from) && from < placeOf(stops[0]!)) {
      stops.unshift(move(base, way, from))
    }
    if (Number.isFinite(to) && to > placeOf(stops.at(-1)!)) {
      stops.push(move(base, way, to))
    }
  }
  return {
    lines: stops.slice(1).map((end, index) => {
      const start = stops[index]!
      return {
        start,
        end,
        text: round(Math.hypot(end.x - start.x, end.y - start.y)),
      }
    }),
    note: null,
  }
}

// Editing goes first. A finger drags the ruler all the time.
export const updateUsual = (
  controller: SceneController,
  masterId: string | null
) => {
  const isBusy = () => controller.isDragging && !controller.sceneModel.ruler
  updateFontThickness(masterId, isBusy)
    .then((isNew) => {
      if (isNew) controller.canvasController.requestUpdate()
    })
    .catch(console.warn)
}

export const createMeasurementReader = (controller: SceneController) => {
  const readComponents = createComponentReader()
  let known: { path: Shape; components: Shape[]; ink: Ink } | null = null
  const readShownInk = (path: Shape, components: Shape[]) => {
    if (known?.path !== path || known.components !== components) {
      known = { path, components, ink: readInk([path, ...components]) }
    }
    return known.ink
  }
  const drag = createDragReader()
  const pace = createPace(() => controller.canvasController.requestUpdate())
  // The master of a drag that could not tell what is usual.
  let unknownMaster: string | null | undefined

  return (): Measurement | null => {
    const { sceneModel: model, canvasController, isDragging } = controller
    const shown = model.glyph
    const { ruler } = model
    // The other tools change a path in place, also while M is held in a drag.
    if (!ruler || isDragging) known = null
    const isPointing =
      model.activeToolIdentifier === 'pointer' && isDragging && !model.turning
    if (!isPointing) {
      drag.end()
      pace.end()
    }
    if (!isDragging && unknownMaster !== undefined) {
      const masterId = unknownMaster
      unknownMaster = undefined
      whenIdle(() => updateUsual(controller, masterId))
    }
    if (!shown || model.hideActiveLayer || (!ruler && !isPointing)) return null

    const glyph = useStore.getState().fontData?.glyphs[shown.glyphId ?? '']
    const readPointer = () => {
      const page = model.pointer && canvasController.localPoint(model.pointer)
      return page && { x: page.x - shown.x, y: page.y - shown.y }
    }

    if (!ruler) {
      const original = glyph?.layers?.[shown.layerId ?? '']?.paths
      const found = pace.run(() => {
        const changed =
          original && drag.read(shown, original, () => readComponents(glyph))
        if (!changed) return null
        const { ink, stroke } = changed
        const masterId = findMaster(glyph, shown.layerId)
        if (masterId !== undefined && !readFontThickness(masterId)) {
          unknownMaster = masterId
        }
        return { stroke, described: describe(ink, stroke, masterId) }
      })
      if (!found) return null
      const { described, stroke } = found
      const pointer = readPointer()
      const place = pointer ?? {
        x: (stroke.start.x + stroke.end.x) / 2,
        y: (stroke.start.y + stroke.end.y) / 2,
      }
      return {
        lines: [stroke],
        note: { ...described, ...place, isAbove: !pointer },
      }
    }

    const ink = readShownInk(shown.glyph.path, readComponents(glyph))
    const masterId = findMaster(glyph, shown.layerId)
    if (masterId !== undefined && !readFontThickness(masterId)) {
      updateUsual(controller, masterId)
    }
    const pointer = readPointer()
    const frame = { advance: shown.glyph.xAdvance, cell: shown.vertical }
    const { line, touched } = ruler
    const across = line && measureLine(ink, line, line.way, frame)
    // The line is what the hand is on now.
    if (across && isDragging) return across
    const place =
      touched && touched.glyphId === shown.glyphId ? touched : pointer
    const under =
      place && measurePoint(ink, place, frame, place === touched, masterId)
    return across || under
      ? {
          lines: [...(across?.lines ?? []), ...(under?.lines ?? [])],
          note: under?.note ?? null,
        }
      : null
  }
}
