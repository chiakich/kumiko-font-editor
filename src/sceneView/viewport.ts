import type { Viewport } from '@/sceneView/CanvasController'

// The controller moves its own view in place.
export const copyView = ({ zoom, pan }: Readonly<Viewport>): Viewport => ({
  zoom,
  pan: { ...pan },
})

export const isSameView = (
  one: Readonly<Viewport>,
  other: Readonly<Viewport>
) =>
  one.zoom === other.zoom &&
  one.pan.x === other.pan.x &&
  one.pan.y === other.pan.y
