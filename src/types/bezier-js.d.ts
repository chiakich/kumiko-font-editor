// The part of https://pomax.github.io/bezierjs/ that Kumiko uses.
declare module 'bezier-js' {
  export interface Point {
    x: number
    y: number
    z?: number
    // The place on the curve, on points that come from one.
    t?: number
  }

  export interface Line {
    p1: Point
    p2: Point
  }

  export interface Projection extends Point {
    t: number
    // The distance to the point that was projected.
    d: number
  }

  export interface Split {
    left: Bezier
    right: Bezier
    span: Point[]
  }

  export class Bezier {
    constructor(...points: Point[])
    constructor(...coordinates: number[])
    points: Point[]
    get(t: number): Point
    project(point: Point): Projection
    lineIntersects(line: Line): number[]
    split(t: number): Split
    split(t1: number, t2: number): Bezier
  }
}
