import { expect, it } from 'vitest'
import {
  parseUfoGuideline,
  readUfoFontGuidelines,
  toUfoGuideline,
  writeUfoFontGuidelines,
} from '@/lib/fontFormats/ufoGuidelines'

const attributes = (guide: ReturnType<typeof toUfoGuideline>) =>
  Object.fromEntries(
    Object.entries(guide).filter(([, value]) => value !== null)
  )

it('reads a guide with only x as vertical and with only y as horizontal', () => {
  expect(parseUfoGuideline({ x: 120 }, 0)).toMatchObject({ x: 120, angle: 90 })
  expect(parseUfoGuideline({ y: 440 }, 0)).toMatchObject({ y: 440, angle: 0 })
})

it('writes such a guide in the same way until it is turned', () => {
  const guide = parseUfoGuideline({ x: 120 }, 0)
  expect(attributes(toUfoGuideline(guide))).toEqual({ x: 120 })
  expect(attributes(toUfoGuideline({ ...guide, x: 130 }))).toEqual({ x: 130 })
  expect(attributes(toUfoGuideline({ ...guide, angle: 80 }))).toEqual({
    x: 120,
    y: 0,
    angle: 80,
  })
})

it('keeps the lock in the name, as glyphsLib does', () => {
  const guide = parseUfoGuideline({ y: 1, name: 'waist [locked]' }, 0)
  expect(guide).toMatchObject({ locked: true, name: 'waist' })
  expect(toUfoGuideline(guide).name).toBe('waist [locked]')
  expect(toUfoGuideline({ ...guide, locked: false }).name).toBe('waist')
  const nameless = toUfoGuideline({ ...guide, name: undefined })
  expect(parseUfoGuideline(nameless, 0)).toMatchObject({
    locked: true,
    name: undefined,
  })
})

it('writes angles between 0 and 360', () => {
  const guide = parseUfoGuideline({ x: 0, y: 0, angle: 0 }, 0)
  expect(toUfoGuideline({ ...guide, angle: -15 }).angle).toBe(345)
  expect(toUfoGuideline({ ...guide, angle: 360 }).angle).toBe(360)
})

it('leaves the guides that were not edited as the file has them', () => {
  const guidelines = [
    { y: 440, note: 'unknown' },
    { x: 10, y: 20, angle: 30, name: 'b', color: '1.0,0,0,1' },
    { x: 7 },
  ]
  const fontinfo = { ascender: 800, guidelines, xHeight: 500 }
  const read = readUfoFontGuidelines(fontinfo).guidelines!
  expect(writeUfoFontGuidelines(fontinfo, read, fontinfo)).toEqual(fontinfo)
  const edited = [{ ...read[1], x: 11 }, read[2], read[0]]
  expect(writeUfoFontGuidelines(fontinfo, edited, fontinfo).guidelines).toEqual(
    [
      { x: 11, y: 20, angle: 30, name: 'b', color: '1,0,0,1' },
      guidelines[2],
      guidelines[0],
    ]
  )
})

it('says nothing for a font without guides', () => {
  const fontinfo = { ascender: 800 }
  expect(readUfoFontGuidelines(fontinfo)).toEqual({})
  expect(writeUfoFontGuidelines(fontinfo, undefined, fontinfo)).toEqual(
    fontinfo
  )
  expect(
    writeUfoFontGuidelines({ ...fontinfo, guidelines: [{ x: 1 }] }, [], {
      guidelines: [{ x: 1 }],
    })
  ).toEqual(fontinfo)
})

it('skips what is not a guide and leaves it where it is in the file', () => {
  const [a, b] = [{ y: 100 }, { y: 200 }]
  const odd = [
    { y: 1, name: 5 },
    { x: '12', angle: 90 },
    { x: 1, y: 1, angle: 'steep' },
    { y: NaN },
    { name: 'nowhere' },
    'text',
    null,
    [1, 2],
  ]
  const guidelines = [a, ...odd, b]
  const { guidelines: read } = readUfoFontGuidelines({ guidelines })
  expect(read!.map(({ y }) => y)).toEqual([100, 200])
  const write = (next: typeof read) =>
    writeUfoFontGuidelines({}, next, { guidelines }).guidelines
  expect(write(read)).toEqual(guidelines)
  expect(write([{ ...read![0], y: 110 }, read![1]])).toEqual([
    { angle: undefined, y: 110 },
    ...odd,
    b,
  ])
  expect(write([])).toEqual(odd)
  expect(readUfoFontGuidelines({ guidelines: odd })).toEqual({})
})

it.each([[[]], ['none'], [{ y: 1 }]])(
  'leaves %j in an untouched file',
  (guidelines) => {
    const raws = { guidelines }
    expect(readUfoFontGuidelines(raws)).toEqual({})
    expect(writeUfoFontGuidelines({}, undefined, raws)).toEqual(raws)
    // Added and deleted again.
    expect(writeUfoFontGuidelines({}, [], raws)).toEqual(raws)
  }
)

it('removes the guides that the user deleted', () => {
  const raws = { guidelines: [{ y: 1 }] }
  expect(writeUfoFontGuidelines(raws, [], raws)).toEqual({})
  expect(writeUfoFontGuidelines({}, undefined, raws)).toEqual(raws)
})

it('tells guides apart that look the same', () => {
  const guidelines = [
    { y: 1, note: 'first' },
    { y: 1, note: 'second' },
    { y: 1, note: 'third' },
  ]
  const raws = { guidelines }
  const read = readUfoFontGuidelines(raws).guidelines!
  const write = (next: typeof read) =>
    writeUfoFontGuidelines({}, next, raws).guidelines
  expect(write(read)).toEqual(guidelines)
  expect(write([read[0], read[2]])).toEqual([guidelines[0], guidelines[2]])
  expect(write([...read, { ...read[0], id: 'copy' }])).toEqual([
    ...guidelines,
    { y: 1 },
  ])
})
