import type { Point } from '@/sceneView/CanvasController'

const DECISION_MS = 90
const DECISION_DISTANCE = 12
const TAP_SLOP = 6

interface TouchPoint extends Point {
  id: number
}

interface Pinch {
  center: Point
  distance: number
}

export interface TouchGestureHandlers<Event extends TouchPoint> {
  onPinch: (from: Pinch, to: Pinch) => void
  onDragStart: (event: Event) => void
  onDragMove: (event: Event) => void
  onDragEnd: (event: Event) => void
}

const pinchOf = (touches: TouchPoint[]): Pinch => {
  const [first, second] = touches as [TouchPoint, TouchPoint]
  return {
    center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    distance: Math.max(1, Math.hypot(first.x - second.x, first.y - second.y)),
  }
}

// Holds the first finger back briefly, so a pinch never starts a tool.
export class TouchGesture<Event extends TouchPoint> {
  private readonly touches = new Map<number, TouchPoint>()
  private phase: 'idle' | 'deciding' | 'drag' | 'pinch' | 'done' = 'idle'
  private held: Event[] = []
  private hasMoved = false
  private pinch: Pinch | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly handlers: TouchGestureHandlers<Event>

  constructor(handlers: TouchGestureHandlers<Event>) {
    this.handlers = handlers
  }

  get isActive() {
    return this.touches.size > 0
  }

  down(event: Event) {
    this.touches.set(event.id, event)
    if (this.phase === 'idle') {
      this.phase = 'deciding'
      this.held = [event]
      this.timer = setTimeout(() => this.startDrag(), DECISION_MS)
    } else if (this.phase === 'deciding' && this.touches.size === 2) {
      this.stopTimer()
      this.phase = 'pinch'
      this.pinch = pinchOf([...this.touches.values()])
    }
  }

  move(event: Event) {
    if (!this.touches.has(event.id)) {
      return
    }
    this.touches.set(event.id, event)
    const start = this.held[0]
    if (this.phase === 'deciding') {
      this.held.push(event)
      if (
        start &&
        Math.hypot(event.x - start.x, event.y - start.y) > DECISION_DISTANCE
      ) {
        this.startDrag()
      }
    } else if (this.phase === 'drag' && event.id === start?.id) {
      this.drag(event)
    } else if (this.phase === 'pinch' && this.pinch) {
      const next = pinchOf([...this.touches.values()])
      this.handlers.onPinch(this.pinch, next)
      this.pinch = next
    }
  }

  up(event: Event, isCancelled = false) {
    if (!this.touches.delete(event.id)) {
      return
    }
    if (this.phase === 'deciding') {
      this.startDrag()
    }
    const start = this.held[0]
    if (this.phase === 'drag' && start && event.id === start.id) {
      this.handlers.onDragEnd(this.hasMoved || isCancelled ? event : start)
      this.phase = 'done'
    } else if (this.phase === 'pinch') {
      // The finger left behind must not pan or draw.
      this.phase = 'done'
    }
    if (this.touches.size === 0) {
      this.reset()
    }
  }

  // The browser took the touch over, so it was not a tap.
  cancel(event: Event) {
    if (this.phase === 'deciding') {
      this.stopTimer()
      this.phase = 'done'
    }
    this.up(event, true)
  }

  reset() {
    this.stopTimer()
    this.touches.clear()
    this.phase = 'idle'
    this.held = []
    this.hasMoved = false
    this.pinch = null
  }

  private startDrag() {
    this.stopTimer()
    this.phase = 'drag'
    const [start, ...moves] = this.held
    this.held = [start!]
    this.handlers.onDragStart(start!)
    for (const move of moves) {
      this.drag(move)
    }
  }

  // A fingertip wobbles during a tap, which must not move anything.
  private drag(event: Event) {
    const start = this.held[0]!
    if (this.hasMoved) {
      this.handlers.onDragMove(event)
      return
    }
    this.held.push(event)
    if (Math.hypot(event.x - start.x, event.y - start.y) > TAP_SLOP) {
      this.hasMoved = true
      this.held.slice(1).forEach((move) => this.handlers.onDragMove(move))
    }
  }

  private stopTimer() {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }
}
