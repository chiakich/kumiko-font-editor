import type { Point } from '@/lib/components/partScaling/outline'

export const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
export const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
export const minus = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y })
export const lengthOf = ({ x, y }: Point) => Math.hypot(x, y)
