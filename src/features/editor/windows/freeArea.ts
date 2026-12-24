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

export const PHONE_BAR_HEIGHT = 52
export const PHONE_NAV_HEIGHT = 64
export const SHEET_SHARE = 0.44
const PHONE_TOOLBAR = 72
// For the bars with the options of a tool.
// In a narrow window it moves aside for the switches at its left.
export const TOOLBAR_CENTER = {
  base: '50%',
  lg: 'calc(100% - 399px)',
  xl: '50%',
}
export const ABOVE_TOOLBAR = { base: '134px', lg: '76px' }

// What the windows cover now.
export const getInsets = ({ height }: Size): Insets => {
  const state = useWindowStore.getState()
  if (!isWideWindow()) {
    return {
      top: PHONE_BAR_HEIGHT,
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

// Keeps the place of the parts free where the character is no smaller for it,
// so that it is at the same place whether they come up or not.
export const getFitInsets = (size: Size, content: Size): Insets => {
  const insets = getInsets(size)
  if (!isWideWindow()) return insets
  const zoom = (size.height - insets.top - insets.bottom) / content.height
  return size.width - insets.right - SIDE >= content.width * zoom
    ? { ...insets, left: SIDE }
    : insets
}

// Where a character is drawn when it is opened, on the page.
export const getFreeBox = () => {
  const size = { width: window.innerWidth, height: window.innerHeight }
  const { top, right, bottom, left } = getFitInsets(size, {
    width: 1.1,
    height: 1,
  })
  return {
    top,
    left,
    width: size.width - left - right,
    height: size.height - top - bottom,
  }
}
