import { describe, expect, it } from 'vitest'
import { extractInk } from '@/lib/tracingImage/inkExtraction'
import { cutCharacter, findCharacters } from '@/lib/tracingImage/inkShapes'
import { drawChuan, drawPicture, drawSan, drawWang, type Rect } from './drawing'

const alphaAt = (
  { alpha, width }: ReturnType<typeof extractInk>,
  x: number,
  y: number
) => alpha[y * width + x]

const WANG = drawWang(100, 100)

describe('extractInk', () => {
  it.each([
    ['even light', {}],
    ['a dark corner', { shadow: 0.75 }],
    ['faint pencil in a shadow', { ink: 165, shadow: 0.5 }],
    ['white on black', { ink: 235, paper: 25 }],
    ['a pink grid', { lines: [[60, 0, 2, 300] as Rect] }],
  ])('keeps the ink and drops the paper with %s', (_, options) => {
    const ink = extractInk(drawPicture(300, 300, WANG, options))
    expect(alphaAt(ink, 150, 106)).toBe(255)
    expect(alphaAt(ink, 150, 194)).toBe(255)
    for (const [x, y] of [
      [5, 5],
      [295, 295],
      [125, 125],
      [61, 200],
    ]) {
      expect(alphaAt(ink, x, y)).toBe(0)
    }
  })

  it('knows the paper of a heavy character that fills the picture', () => {
    const heavy: Rect[] = [
      [4, 4, 192, 40],
      [4, 80, 192, 40],
      [4, 156, 192, 40],
      [80, 4, 40, 192],
    ]
    const ink = extractInk(drawPicture(200, 200, heavy))
    expect(alphaAt(ink, 100, 100)).toBe(255)
    expect(alphaAt(ink, 20, 60)).toBe(0)
  })

  it('finds nothing on empty paper', () => {
    const paper = drawPicture(300, 300, [], { shadow: 0.4 })
    expect(extractInk(paper).alpha.some(Boolean)).toBe(false)
    expect(findCharacters(paper)).toEqual([])
    expect(
      cutCharacter(paper, { x: 0, y: 0, width: 90, height: 90 })
    ).toBeNull()
  })
})

describe('findCharacters', () => {
  it.each([
    ['王', drawWang],
    ['三', drawSan],
    ['川', drawChuan],
  ])('sees one character in a picture of %s', (_, draw) => {
    const picture = drawPicture(300, 300, draw(100, 100), { shadow: 0.6 })
    expect(findCharacters(picture)).toEqual([
      { x: 100, y: 100, width: 100, height: 100 },
    ])
  })

  it('separates the characters of a sheet in reading order', () => {
    const draws = [drawWang, drawSan, drawChuan, drawChuan, drawWang, drawSan]
    const places = draws.map((_, index) => ({
      x: 40 + (index % 3) * 150,
      // Nobody writes in a straight line.
      y: 40 + Math.floor(index / 3) * 150 + (index % 3) * 8,
    }))
    const picture = drawPicture(
      500,
      360,
      draws.flatMap((draw, index) => draw(places[index].x, places[index].y)),
      { shadow: 0.5 }
    )
    expect(findCharacters(picture)).toEqual(
      places.map((place) => ({ ...place, width: 100, height: 100 }))
    )
  })
})

describe('cutCharacter', () => {
  it('shrinks a rough box to the ink and leaves the neighbours out', () => {
    const picture = drawPicture(420, 300, [
      ...drawWang(40, 100),
      ...drawWang(170, 100),
      [300, 0, 3, 300],
    ])
    const cut = cutCharacter(picture, {
      x: 130,
      y: 70,
      width: 173,
      height: 170,
    })
    expect(cut?.box).toEqual({ x: 170, y: 100, width: 100, height: 100 })
    expect([cut?.ink.width, cut?.ink.height]).toEqual([100, 100])
  })

  it('keeps a character that the box itself cuts', () => {
    const picture = drawPicture(300, 300, WANG)
    const cut = cutCharacter(picture, {
      x: 110,
      y: 90,
      width: 100,
      height: 120,
    })
    expect(cut?.box).toEqual({ x: 110, y: 100, width: 90, height: 100 })
  })

  it('accepts a box that reaches out of the picture', () => {
    const picture = drawPicture(300, 300, WANG)
    const cut = cutCharacter(picture, {
      x: -50,
      y: -50,
      width: 900,
      height: 900,
    })
    expect(cut?.box).toEqual({ x: 100, y: 100, width: 100, height: 100 })
  })
})
