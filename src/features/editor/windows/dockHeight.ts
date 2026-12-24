// Read by the window of the parts, which ends above the dock.
export const DOCK_HEIGHT = '--editor-dock-height'

export const shareDockHeight = (dock: HTMLElement | null) => {
  if (!dock) return
  const { style } = document.documentElement
  const share = () => style.setProperty(DOCK_HEIGHT, `${dock.offsetHeight}px`)
  share()
  const observer = new ResizeObserver(share)
  observer.observe(dock)
  return () => {
    observer.disconnect()
    style.removeProperty(DOCK_HEIGHT)
  }
}
