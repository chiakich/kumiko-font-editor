// The windows and tools around the dock leave room for it.
export const DOCK_HEIGHT = '--editor-dock-height'
export const DOCK_WIDTH = '--editor-dock-width'

export const shareDockSize = (dock: HTMLElement | null) => {
  if (!dock) return
  const { style } = document.documentElement
  const share = () => {
    style.setProperty(DOCK_HEIGHT, `${dock.offsetHeight}px`)
    style.setProperty(DOCK_WIDTH, `${dock.offsetWidth}px`)
  }
  share()
  const observer = new ResizeObserver(share)
  observer.observe(dock)
  return () => {
    observer.disconnect()
    style.removeProperty(DOCK_HEIGHT)
    style.removeProperty(DOCK_WIDTH)
  }
}
