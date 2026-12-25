import { proofOpened } from '@/features/editor/proof/proofOpened'
import { DOCK_WIDTH } from '@/features/editor/windows/dockSize'
import {
  isDetailsFolded,
  useWindowStore,
} from '@/features/editor/windows/windowStore'
import {
  isRoomyWindow,
  isWideWindow,
  useIsRoomy,
  useIsWide,
} from '@/features/editor/windows/windowSize'

export interface Insets {
  top: number
  right: number
  bottom: number
  left: number
}

interface Size {
  width: number
  height: number
}

export const EDGE = 16
export const WINDOW_WIDTH = 288
// Below the bars in the corners.
export const WINDOW_TOP = 76
const SIDE = EDGE + WINDOW_WIDTH
const TOOLBAR = 76
export const CARD_WIDTH = 340
// The part of the frame at each side that is empty.
const AIR = 0.055

export const PHONE_BAR_HEIGHT = 52
export const PHONE_NAV_HEIGHT = 64
export const SHEET_SHARE = 0.44
const PHONE_TOOLBAR = 72
// The bars with what is selected. Their lower edge is in the air of the frame.
export const PHONE_BARS_TOP = PHONE_BAR_HEIGHT + 4
const PHONE_BARS_HEIGHT = 40
const TOOLBAR_HALF = 212
const DOCK_END = `var(${DOCK_WIDTH}, 0px) + ${EDGE + 8}px`
const BESIDE_DOCK = `calc(${DOCK_END} + ${TOOLBAR_HALF}px)`
// In a narrow window it moves aside for the switches at its left.
export const TOOLBAR_CENTER = {
  base: '50%',
  lg: `max(50%, ${BESIDE_DOCK})`,
}
// For the bars with the options of a tool.
export const ABOVE_TOOLBAR = { base: '134px', lg: '76px' }

// What the windows cover now.
export const getInsets = ({ height }: Size): Insets => {
  const state = useWindowStore.getState()
  if (!isWideWindow()) {
    return {
      top: PHONE_BARS_TOP + PHONE_BARS_HEIGHT,
      right: 0,
      bottom:
        PHONE_NAV_HEIGHT +
        (state.parts.isOpen || state.sheet
          ? Math.round(height * SHEET_SHARE)
          : PHONE_TOOLBAR),
      left: 0,
    }
  }
  return {
    top: WINDOW_TOP,
    right: isDetailsFolded(state, isRoomyWindow()) ? 0 : SIDE,
    bottom: TOOLBAR,
    left: state.parts.isOpen ? SIDE : 0,
  }
}

export const useInsets = (size: Size) => {
  useWindowStore((state) => `${state.parts.isOpen}${state.sheet}`)
  useWindowStore((state) => state.isFolded)
  useIsWide()
  useIsRoomy()
  return getInsets(size)
}

const BAR_GAP = 8

// For a bar that is wider than the toolbar below it: over its middle, or as
// near to it as the windows allow.
export const useBarPlace = () => {
  const { left, right } = useInsets({
    width: window.innerWidth,
    height: window.innerHeight,
  })
  if (!useIsWide()) {
    return {
      left: '50%',
      transform: 'translateX(-50%)',
      maxW: `calc(100% - ${BAR_GAP}px)`,
    }
  }
  const middle = `max(50vw, ${BESIDE_DOCK})`
  const start = `max(${left + BAR_GAP}px, ${DOCK_END})`
  const end = `100vw - ${right + BAR_GAP}px`
  return {
    left: TOOLBAR_CENTER.lg,
    transform: `translateX(min(max(-50%, ${start} - ${middle}), ${end} - ${middle} - 100%))`,
    maxW: `calc(${end} - ${start})`,
  }
}

const getFitZoom = (size: Size, content: Size, rooms: Insets) =>
  Math.min(
    (size.width - rooms.left - rooms.right) / content.width,
    (size.height - rooms.top - rooms.bottom) / content.height
  )

// The middle of the canvas, or as near to it as the windows allow, also those
// at the left that are closed now: most characters stay where the last one was.
export const getFitInsets = (
  size: Size,
  content: Size,
  rooms: Insets = getInsets(size)
): Insets => {
  if (!isWideWindow()) return rooms
  const width = content.width * getFitZoom(size, content, rooms)
  const middle = (size.width - width) / 2
  const air = width * AIR
  const last = size.width - rooms.right - width + air
  const place = (left: number) => Math.min(Math.max(middle, left - air), last)
  const besideCards = place(proofOpened.get() ? EDGE + CARD_WIDTH : SIDE)
  const left = besideCards >= SIDE - air ? besideCards : place(rooms.left)
  return { ...rooms, left, right: size.width - left - width }
}

// Of a character in full width, with the margins of its preview.
const FULL_WIDTH = { width: 1.16, height: 1.22 }

// Where a character is drawn when it is opened, on the page.
export const getFitBox = (content: Size = FULL_WIDTH) => {
  const size = { width: window.innerWidth, height: window.innerHeight }
  const rooms = getFitInsets(size, content)
  const zoom = getFitZoom(size, content, rooms)
  const width = content.width * zoom
  const height = content.height * zoom
  return {
    top: (size.height + rooms.top - rooms.bottom - height) / 2,
    left: (size.width + rooms.left - rooms.right - width) / 2,
    width,
    height,
  }
}

export const useFitBox = (content?: Size) => {
  useInsets({ width: window.innerWidth, height: window.innerHeight })
  return getFitBox(content)
}
