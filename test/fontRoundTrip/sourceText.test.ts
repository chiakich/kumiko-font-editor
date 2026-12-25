import { describe, expect, it } from 'vitest'
import { alignLines } from '@/lib/fontFormats/alignLines'
import { keepGlifText, keepPlistText } from '@/lib/fontFormats/sourceText'
import { parseGlifText, serializeGlifRecord } from '@/lib/fontFormats/ufoGlif'
import { parseXmlPlist, serializeXmlPlist } from '@/lib/fontFormats/ufoPlist'
import type { UfoGlyphRecord } from '@/lib/fontFormats/ufoTypes'

// Other order, spacing, tabs, comments, defaults and an element of its own.
const FOREIGN = `<?xml version='1.0' encoding='UTF-8'?>
<glyph format="2" name="A">
\t<!-- drawn by hand -->
\t<unicode hex="0041"/>
\t<advance width="500.0"/>
\t<outline>
\t\t<contour>
\t\t\t<point type="line" y="0" x="0"/>
\t\t\t<!-- the stem -->
\t\t\t<point type="line" y="700" x="0" smooth="no"/>
\t\t\t<point type="line" y="700" x="80"/>
\t\t\t<point type="line" y="0" x="80"/>
\t\t</contour>
\t\t<component base="B" xScale="1" yScale="1" xOffset="20"/>
\t</outline>
\t<lib>
\t\t<dict>
\t\t\t<key>z</key>
\t\t\t<string>it's</string>
\t\t\t<key>a</key>
\t\t\t<integer>1</integer>
\t\t</dict>
\t</lib>
</glyph>
`

const read = (text: string) => parseGlifText(text, 'A_.glif') as UfoGlyphRecord

// As our own model of a glyph writes it: without the defaults.
const write = (record: UfoGlyphRecord) =>
  serializeGlifRecord({
    ...record,
    components: record.components.map((component) => ({
      base: component.base,
      ...(component.xScale !== 1 && { xScale: component.xScale }),
      ...(component.yScale !== 1 && { yScale: component.yScale }),
      ...(component.xOffset && { xOffset: component.xOffset }),
    })),
  })

const edit = (source: string, change: (record: UfoGlyphRecord) => void) => {
  const record = read(source)
  const asRead = write(record)
  const next = structuredClone(record)
  change(next)
  return keepGlifText({ source, asRead, now: write(next) })
}

const moveNode = (record: UfoGlyphRecord) => {
  record.contours[0]!.points[1]!.y = 720
}

const diff = (before: string, after: string) => {
  const [a, b] = [before.split('\n'), after.split('\n')]
  const kept = alignLines(a, b)
  const places = new Set(kept)
  return {
    removed: a.filter((_, index) => kept[index]! < 0),
    added: b.filter((_, index) => !places.has(index)),
  }
}

describe('keeping a file as another program wrote it', () => {
  it('does not touch it without a change', () => {
    expect(edit(FOREIGN, () => {})).toEqual({
      text: FOREIGN,
      how: 'untouched',
    })
  })

  it('changes one line for one node', () => {
    const { text, how } = edit(FOREIGN, moveNode)
    expect(how).toBe('patched')
    expect(diff(FOREIGN, text)).toEqual({
      removed: ['\t\t\t<point type="line" y="700" x="0" smooth="no"/>'],
      added: ['\t\t\t<point x="0" y="720" type="line"/>'],
    })
  })

  it('writes a file that we reproduce exactly', () => {
    const own = write(read(FOREIGN))
    expect(edit(own, moveNode).how).toBe('exact')
  })

  it.each<[string, (record: UfoGlyphRecord) => void, number, number]>([
    [
      'a node more',
      ({ contours }) =>
        contours[0]!.points.splice(2, 0, { x: 5, y: 6, type: 'line' }),
      0,
      1,
    ],
    ['a node less', ({ contours }) => contours[0]!.points.splice(2, 1), 1, 0],
    [
      'a contour more',
      ({ contours }) =>
        contours.push({ points: [{ x: 5, y: 6, type: 'move' }] }),
      0,
      3,
    ],
    ['no contour', ({ contours }) => contours.pop(), 6, 0],
    [
      'another component',
      ({ components }) => (components[0]!.base = 'C'),
      1,
      1,
    ],
    ['no component', ({ components }) => components.pop(), 1, 0],
    ['another width', (record) => (record.advance.width = 600), 1, 1],
    ['a second code point', ({ unicodes }) => unicodes.push('0391'), 0, 1],
    ['an entry more', ({ lib }) => (lib!.new = 'x'), 0, 2],
    ['another value', ({ lib }) => (lib!.a = 2), 1, 1],
    ['an entry less', ({ lib }) => delete lib!.z, 2, 0],
    ['no entries', (record) => (record.lib = null), 8, 0],
    ['a note', (record) => (record.note = 'a & b'), 0, 1],
  ])('changes only those lines: %s', (_, change, removed, added) => {
    const { text, how } = edit(FOREIGN, change)
    expect(how).toBe('patched')
    const found = diff(FOREIGN, text)
    expect([found.removed.length, found.added.length]).toEqual([removed, added])

    const expected = read(FOREIGN)
    change(expected)
    expect({ ...read(text), sourceHash: '' }).toMatchObject({
      contours: expected.contours,
      advance: expected.advance,
      unicodes: expected.unicodes,
      lib: expected.lib,
      note: expected.note,
    })
  })

  it('keeps line ends', () => {
    const windows = FOREIGN.replaceAll('\n', '\r\n')
    const { text, how } = edit(windows, moveNode)
    expect(how).toBe('patched')
    expect(text.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/)
    expect(diff(windows, text).added).toHaveLength(1)
  })

  it('writes the glyph our way where the lines do not fit', () => {
    const oneLine = FOREIGN.replace(/\n\s*/g, '')
    const { text, how } = edit(oneLine, moveNode)
    expect(how).toBe('rewritten')
    expect(read(text).contours[0]!.points[1]!.y).toBe(720)
  })

  it('never puts a change in the wrong place', () => {
    // The same line twice, in the other order than ours.
    const twins = FOREIGN.replace(
      "<string>it's</string>",
      '<integer>1</integer>'
    )
    const source = twins.replace(
      /(\t+<key>z<\/key>\n.*\n)(\t+<key>a<\/key>\n.*\n)/,
      '$2$1'
    )
    const { text } = edit(source, ({ lib }) => (lib!.z = 7))
    expect(read(text).lib).toEqual({ a: 1, z: 7 })
  })
})

describe('keeping a plist', () => {
  const list = (names: string[]) =>
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <!-- by hand -->
${names.map((name) => `    <key>${name}</key>\n    <string>${name}.glif</string>\n`).join('')}  </dict>
</plist>
`

  it('changes only the entry, also in a long list', () => {
    const names = Array.from({ length: 20_000 }, (_, index) => `g${index}`)
    const source = list(names.reverse())
    const data = parseXmlPlist(source) as Record<string, unknown>
    const asRead = serializeXmlPlist(data)
    const { text, how } = keepPlistText({
      source,
      asRead,
      now: serializeXmlPlist({ ...data, g7: 'other.glif' }),
    })
    expect(how).toBe('patched')
    expect(diff(source, text)).toEqual({
      removed: ['    <string>g7.glif</string>'],
      added: ['    <string>other.glif</string>'],
    })
  })
})

describe('lines that two texts share', () => {
  it('pairs equal lines only, in order', () => {
    let seed = 7
    const next = (limit: number) => {
      seed = (seed * 48_271) % 2_147_483_647
      return seed % limit
    }
    for (let round = 0; round < 300; round += 1) {
      const a = Array.from({ length: next(20) }, () => `${next(8)}`)
      const b = a.filter(() => next(4) > 0)
      const found = alignLines(a, b)
      const used = [...found].filter((at) => at >= 0)
      expect(used).toEqual([...new Set(used)].sort((x, y) => x - y))
      found.forEach((at, index) => {
        if (at >= 0) expect(b[at]).toBe(a[index])
      })
    }
  })
})
