import { describe, expect, it } from 'vitest'
import { extractInk } from '@/lib/tracingImage/inkExtraction'
import {
  cutCharacter,
  findCharacters,
  sharpenCut,
} from '@/lib/tracingImage/inkShapes'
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

  it.each([
    ['thick strokes', { ink: 30, paper: 240 }],
    ['thick strokes, white on black', { ink: 235, paper: 20 }],
  ])('fills %s in a tight crop', (_, options) => {
    const picture = drawPicture(
      240,
      240,
      [
        [8, 8, 224, 72],
        [8, 160, 224, 72],
        [8, 8, 72, 224],
        [160, 8, 72, 224],
      ],
      options
    )
    const ink = extractInk(picture)
    expect(alphaAt(ink, 44, 120)).toBe(255)
    expect(alphaAt(ink, 120, 44)).toBe(255)
    expect(alphaAt(ink, 120, 120)).toBe(0)
    expect(alphaAt(ink, 3, 3)).toBe(0)
    expect(findCharacters(picture)).toEqual([
      { x: 8, y: 8, width: 224, height: 224 },
    ])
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

describe('findCharacters with more than characters in the picture', () => {
  const places = [0, 1, 2, 3, 4, 5].map((index) => ({
    x: 50 + (index % 3) * 160,
    y: 50 + Math.floor(index / 3) * 160,
    width: 100,
    height: 100,
  }))
  const written = places.flatMap(({ x, y }, index) =>
    [drawWang, drawSan, drawChuan][index % 3](x, y)
  )

  it('takes no ruled cell for a character', () => {
    const lines: Rect[] = [
      ...[20, 180, 340, 500].map((x): Rect => [x, 0, 3, 360]),
      ...[20, 180, 340].map((y): Rect => [0, y, 520, 3]),
    ]
    const page = drawPicture(520, 360, [...written, ...lines])
    expect(findCharacters(page)).toEqual(places)
    const table = lines.map(
      ([x, y, width, height]): Rect =>
        width === 3 ? [x, 20, 3, 323] : [20, y, 483, height]
    )
    expect(
      findCharacters(drawPicture(520, 360, [...written, ...table]))
    ).toEqual(places)
  })

  it('takes no desk for a character', () => {
    const desk: Rect[] = [
      [0, 0, 520, 20],
      [0, 0, 20, 360],
      [500, 0, 20, 360],
      [0, 340, 520, 20],
    ]
    expect(
      findCharacters(drawPicture(520, 360, [...written, ...desk]))
    ).toEqual(places)
  })

  it('offers nothing when lines run through the only character', () => {
    const lines = [40, 100, 160, 220, 280].flatMap((at): Rect[] => [
      [at, 0, 2, 300],
      [0, at, 300, 2],
    ])
    expect(findCharacters(drawPicture(300, 300, [...WANG, ...lines]))).toEqual(
      []
    )
  })
})

describe('cutCharacter', () => {
  it('keeps thin strokes at the sides of a box that fits exactly', () => {
    const thin = drawPicture(300, 300, [
      [100, 100, 6, 100],
      [147, 100, 6, 90],
      [194, 100, 6, 100],
    ])
    const box = { x: 100, y: 100, width: 100, height: 100 }
    expect(cutCharacter(thin, box)?.box).toEqual(box)
  })

  it('takes the ink from a sharper copy of the same place', () => {
    const cut = cutCharacter(drawPicture(300, 300, WANG), {
      x: 90,
      y: 90,
      width: 120,
      height: 120,
    })!
    const sharp = drawPicture(
      600,
      600,
      WANG.map(([x, y, w, h]): Rect => [x * 2, y * 2, w * 2, h * 2])
    )
    const box = { x: 200, y: 200, width: 200, height: 200 }
    expect(sharpenCut(cut, { pixels: sharp, box }).width).toBe(200)
    expect(sharpenCut(cut, null)).toBe(cut.ink)
    const blank = drawPicture(600, 600, [])
    expect(sharpenCut(cut, { pixels: blank, box })).toBe(cut.ink)
  })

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
