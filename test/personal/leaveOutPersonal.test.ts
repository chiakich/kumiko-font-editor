import { describe, expect, it } from 'vitest'
import { parseGlifText } from '@/lib/fontFormats/ufoGlif'
import { leaveOutPersonal } from '@/lib/personal/leaveOutPersonal'

const MARK = 'public.markColor'
const entry = (key: string, value: string) => `      <key>${key}</key>
      <string>${value}</string>
`
const NESTED = `      <key>nested</key>
      <dict>
        <key>${MARK}</key>
        <string>not a colour</string>
      </dict>
`
const makeGlif = (
  entries = '',
  width = 500
) => `<?xml version="1.0" encoding="UTF-8"?>
<glyph name="A" format="2">
  <advance width="${width}"/>
  <note>a &lt;lib&gt; it's fine</note>
  <outline>
  </outline>
${entries && `  <lib>\n    <dict>\n${entries}    </dict>\n  </lib>\n`}</glyph>
`
const RED = entry(MARK, '1,0,0,1')
const BLUE = entry(MARK, '0,0,1,1')
const OTHER = entry('other', 'x')
const PATH = 'Font.ufo/glyphs/A_.glif'

const send = (ours: string | null, inBranch: string | null) =>
  leaveOutPersonal(PATH, ours, inBranch)

describe('sending without what is personal', () => {
  it.each([
    ['removed', ''],
    ['changed', BLUE],
  ])(
    'sends the very file of the branch when only the colour is %s',
    (_, mine) => {
      const inBranch = makeGlif(RED + OTHER).replace(
        '<advance',
        '<!-- x --> <advance'
      )
      const ours = makeGlif(mine + OTHER).replace(
        '<advance',
        '<!-- x --> <advance'
      )
      expect(send(ours, inBranch)).toBe(inBranch)
    }
  )

  it('never adds a colour', () => {
    expect(send(makeGlif(RED), makeGlif())).toBe(makeGlif())
    expect(send(makeGlif(RED, 600), makeGlif())).toBe(makeGlif('', 600))
    expect(send(makeGlif(RED + OTHER), null)).toBe(makeGlif(OTHER))
    expect(send(makeGlif(RED), null)).toBe(makeGlif())
  })

  it.each([
    ['first', RED + OTHER, BLUE + OTHER],
    ['last', OTHER + RED, OTHER + BLUE],
    ['gone', OTHER + RED, OTHER],
    ['alone', RED, ''],
    ['after a dict', NESTED + RED, NESTED + BLUE],
  ])(
    'keeps the colour of the branch in an edited glyph: %s',
    (_, theirs, mine) => {
      expect(send(makeGlif(mine, 600), makeGlif(theirs))).toBe(
        makeGlif(theirs, 600)
      )
    }
  )

  it('finds a place for it in a lib that differs', () => {
    const sent = send(makeGlif(NESTED, 600), makeGlif(OTHER + RED))!
    expect(parseGlifText(sent, PATH).lib).toEqual({
      nested: { [MARK]: 'not a colour' },
      [MARK]: '1,0,0,1',
    })
    const empty = makeGlif('', 600).replace(
      '</glyph>',
      '  <lib>\n    <dict/>\n  </lib>\n</glyph>'
    )
    expect(send(empty, makeGlif(RED))).toBe(makeGlif(RED, 600))
  })

  it('leaves an entry of the same name further inside alone', () => {
    expect(send(makeGlif(NESTED), null)).toBe(makeGlif(NESTED))
  })

  it('keeps the colour when a glyph gets another name', () => {
    const renamed = makeGlif().replace('name="A"', 'name="B"')
    expect(
      leaveOutPersonal('Font.ufo/glyphs/B_.glif', renamed, makeGlif(RED))
    ).toBe(makeGlif(RED).replace('name="A"', 'name="B"'))
  })

  it('still removes a glyph', () => {
    expect(send(null, makeGlif(RED))).toBeNull()
  })

  it('never touches the folder for personal data', () => {
    const path = 'fonts/Font.ufo/data/com.kumiko.fontEditor/personal.json'
    expect(leaveOutPersonal(path, 'mine', null)).toBeNull()
    expect(leaveOutPersonal(path, 'mine', 'theirs')).toBe('theirs')
    expect(leaveOutPersonal(path, null, 'theirs')).toBe('theirs')
  })

  it('passes everything else on', () => {
    for (const path of [
      'Font.glyphs',
      'Font.ufo/lib.plist',
      'Font.ufo/data/com.other/personal.json',
    ]) {
      expect(leaveOutPersonal(path, makeGlif(RED), makeGlif())).toBe(
        makeGlif(RED)
      )
    }
  })
})
