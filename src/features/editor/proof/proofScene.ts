import { readLiveGlyph } from '@/features/editor/proof/liveOutline'
import {
  createProofShapes,
  readProofKerning,
  toProofShape,
  type ProofShape,
} from '@/features/editor/proof/proofShapes'
import {
  buildOwnItems,
  buildUsualItems,
  placeItems,
  type ProofItem,
} from '@/features/editor/proof/proofText'
import {
  getProofCharacter,
  isHanCharacter,
} from '@/features/editor/proof/proofNeighbours'
import { getStructureBodyBox } from '@/lib/qualityCheck/hanClassification'
import type { PositionedGlyph } from '@/sceneView'
import { useStore, type GlobalState } from '@/store'

export const BLOCK_CELL = 40
export const PROOF_LINES = [
  { id: 'small', size: 16, rowHeight: 24, rows: 5 },
  { id: 'medium', size: 24, rowHeight: 34, rows: 1 },
  { id: 'large', size: 40, rowHeight: 50, rows: 1 },
] as const
export type ProofLineId = (typeof PROOF_LINES)[number]['id']

const MIN_WAIT = 30
const INTERVAL = 120
// More than fit in the widest line, also where glyphs are narrow.
const USUAL_COUNT = 300
const INK_ON_LIGHT = '#080B0D'
const INK_ON_DARK = '#FFFFFF'

export interface ProofContent {
  glyphId: string
  neighbourIds: string[]
  text: string
  isDark: boolean
}

export interface ProofCanvases {
  block: HTMLCanvasElement | null
  lines: Partial<Record<ProofLineId, HTMLCanvasElement | null>>
}

const SOURCES = [
  'activeMasterId',
  'editLocation',
  'fontData',
  'outlinePreview',
  'selectedLayerId',
] as const satisfies Array<keyof GlobalState>

const findGlyphIds = (() => {
  let source: object | null = null
  let ids = new Map<string, string>()
  return (glyphs: NonNullable<GlobalState['fontData']>['glyphs']) => {
    if (source !== glyphs) {
      source = glyphs
      ids = new Map()
      for (const glyph of Object.values(glyphs)) {
        const character = getProofCharacter(glyph)
        if (character !== null && !ids.has(character)) {
          ids.set(character, glyph.id)
        }
      }
    }
    return ids
  }
})()

const prepare = (canvas: HTMLCanvasElement, isDark: boolean) => {
  const { clientWidth: width, clientHeight: height } = canvas
  const context = canvas.getContext('2d')
  if (!context || width === 0) return null
  const ratio = window.devicePixelRatio || 1
  const pixels = [Math.round(width * ratio), Math.round(height * ratio)]
  if (canvas.width !== pixels[0] || canvas.height !== pixels[1]) {
    canvas.width = pixels[0]!
    canvas.height = pixels[1]!
  }
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = isDark ? INK_ON_DARK : INK_ON_LIGHT
  context.strokeStyle = context.fillStyle
  return { context, ratio, width }
}

type Page = NonNullable<ReturnType<typeof prepare>>

// Text has its baseline on whole pixels too.
const fillShape = (
  { context, ratio }: Page,
  { path }: ProofShape,
  x: number,
  baseline: number,
  scale: number
) => {
  const y = Math.round(baseline * ratio)
  context.setTransform(scale * ratio, 0, 0, -scale * ratio, x * ratio, y)
  context.fill(path)
}

const strokeBox = (
  { context, ratio }: Page,
  x: number,
  center: number,
  width: number,
  height: number
) => {
  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  context.globalAlpha = 0.35
  context.strokeRect(
    x + width * 0.12,
    center - height * 0.38,
    width * 0.76,
    height * 0.76
  )
  context.globalAlpha = 1
}

// Browser zoom and another screen change it without any change of size.
const watchPixelRatio = (onChange: () => void) => {
  let query: MediaQueryList | undefined
  const watch = () => {
    query = window.matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`)
    query?.addEventListener('change', handleChange, { once: true })
  }
  const handleChange = () => {
    watch()
    onChange()
  }
  watch()
  return () => query?.removeEventListener('change', handleChange)
}

export const createProofScene = (
  canvases: ProofCanvases,
  onMissingChange: (characters: string[]) => void
) => {
  let content: ProofContent | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let drawnAt = -Infinity
  let missing = ''
  let isPressed = false
  let isStale = false
  let liveOutline: { coordinates: Float64Array; advance: number } | null = null

  const draw = (live: PositionedGlyph | null = null) => {
    isStale = false
    const isVisible = [canvases.block, ...Object.values(canvases.lines)].some(
      (canvas) => canvas?.clientWidth
    )
    if (!content || !isVisible) return
    const state = useStore.getState()
    const { fontData } = state
    const glyph = fontData?.glyphs[content.glyphId]
    if (!fontData || !glyph) return
    drawnAt = performance.now()

    const { isDark, neighbourIds, text } = content
    const toItem = (id: string): ProofItem => ({
      glyphId: id,
      character: fontData.glyphs[id]
        ? (getProofCharacter(fontData.glyphs[id]) ?? '')
        : '',
    })
    const current = toItem(glyph.id)
    const items = text.trim()
      ? buildOwnItems(
          text,
          current,
          (character) => findGlyphIds(fontData.glyphs).get(character) ?? null
        )
      : buildUsualItems(current, neighbourIds.map(toItem), USUAL_COUNT)
    const place = items.findIndex(({ glyphId }) => glyphId === glyph.id)
    const known = shapes.read(state, glyph.id, [
      ...neighbourIds,
      ...items.flatMap(({ glyphId }) => glyphId ?? []),
    ])
    if (live) known.set(glyph.id, toProofShape(live))

    const box = getStructureBodyBox(fontData)
    const middle = (box.top + box.bottom) / 2
    const em = box.unitsPerEm

    const block = canvases.block && prepare(canvases.block, isDark)
    if (block) {
      const scale = BLOCK_CELL / em
      for (let index = 0; index < 9; index += 1) {
        const id =
          index === 4 ? glyph.id : neighbourIds[index < 4 ? index : index - 1]
        const shape = known.get(id ?? '')
        if (!shape) continue
        const left = ((index % 3) + 0.5) * BLOCK_CELL
        const top = (Math.floor(index / 3) + 0.5) * BLOCK_CELL
        fillShape(
          block,
          shape,
          left - (shape.advance * scale) / 2,
          top + middle * scale,
          scale
        )
      }
    }

    const advances = items.map(({ character, glyphId }) => {
      const shape = glyphId === null ? undefined : known.get(glyphId)
      if (shape) return shape.advance
      return character === ' '
        ? em / 4
        : isHanCharacter(character) || /[\u3000-\u30ff]/u.test(character)
          ? em
          : em / 2
    })
    const kerns = items.map(({ glyphId }, index) =>
      index === 0
        ? 0
        : readProofKerning(state, items[index - 1]!.glyphId, glyphId)
    )
    for (const { id, size, rowHeight, rows } of PROOF_LINES) {
      const canvas = canvases.lines[id]
      const line = canvas ? prepare(canvas, isDark) : null
      if (!line) continue
      const scale = size / em
      const placed = placeItems(
        advances.map((advance) => advance * scale),
        kerns.map((kern) => kern * scale),
        place,
        line.width,
        rows
      )
      for (const { index, row, x } of placed) {
        const { character, glyphId } = items[index]!
        const center = (row + 0.5) * rowHeight
        const shape = glyphId === null ? undefined : known.get(glyphId)
        if (shape) {
          fillShape(line, shape, x, center + middle * scale, scale)
        } else if (glyphId === null && character.trim()) {
          strokeBox(line, x, center, advances[index]! * scale, size)
        }
      }
    }

    const absent = new Set(
      items.flatMap(({ character, glyphId }) =>
        glyphId === null && character.trim() ? character : []
      )
    )
    const nextMissing = [...absent].join('')
    if (nextMissing !== missing) {
      missing = nextMissing
      onMissingChange([...absent])
    }
  }

  const readOwnLiveGlyph = () => {
    const live = isPressed ? readLiveGlyph() : null
    return live?.glyphId === content?.glyphId ? live : null
  }

  const hasMoved = (live: PositionedGlyph) => {
    const { path, xAdvance: advance } = live.glyph
    const coordinates = path.coordinates ?? new Float64Array()
    const isSame =
      liveOutline?.advance === advance &&
      liveOutline.coordinates.length === coordinates.length &&
      liveOutline.coordinates.every((value, i) => value === coordinates[i])
    if (!isSame) liveOutline = { coordinates: coordinates.slice(), advance }
    return !isSame
  }

  const schedule = () => {
    if (timer !== undefined) return
    // The canvas shows a change first.
    const wait = Math.max(
      isPressed ? INTERVAL : MIN_WAIT,
      drawnAt + INTERVAL - performance.now()
    )
    timer = setTimeout(() => {
      timer = undefined
      const live = readOwnLiveGlyph()
      if ((live && hasMoved(live)) || isStale) draw(live)
      if (isPressed) schedule()
    }, wait)
  }
  const redraw = () => {
    isStale = true
    schedule()
  }

  const shapes = createProofShapes(redraw)
  const stopWatching = watchPixelRatio(redraw)
  const unsubscribe = useStore.subscribe((state, previous) => {
    if (SOURCES.some((key) => state[key] !== previous[key])) redraw()
  })
  const handlePress = ({ target }: PointerEvent) => {
    if (!(target instanceof HTMLCanvasElement)) return
    if (!target.dataset.editorCanvas) return
    isPressed = true
    liveOutline = null
    schedule()
  }
  const handleRelease = () => {
    if (!isPressed) return
    isPressed = false
    redraw()
  }
  window.addEventListener('pointerdown', handlePress, true)
  window.addEventListener('pointerup', handleRelease, true)
  window.addEventListener('pointercancel', handleRelease, true)

  return {
    show: (next: ProofContent) => {
      content = next
      draw(readOwnLiveGlyph())
    },
    resize: () => draw(readOwnLiveGlyph()),
    stop: () => {
      clearTimeout(timer)
      shapes.stop()
      stopWatching()
      unsubscribe()
      window.removeEventListener('pointerdown', handlePress, true)
      window.removeEventListener('pointerup', handleRelease, true)
      window.removeEventListener('pointercancel', handleRelease, true)
    },
  }
}
