import { describe, expect, it } from 'vitest'
import type { GlyphData, GlyphLayerData } from '@/domain'
import { mergePersonal } from '@/lib/personal/mergePersonal'
import { putPersonal, takePersonal } from '@/lib/personal/personalGlyph'
import {
  readPersonalFolder,
  writePersonalFolder,
  type PersonalData,
} from '@/lib/personal/personalFolder'

const makeLayer = (
  id: string,
  extra: Partial<GlyphLayerData> = {}
): GlyphLayerData => ({
  id,
  name: id,
  type: 'backup',
  associatedMasterId: 'light',
  paths: [],
  componentRefs: [],
  anchors: [],
  guidelines: [],
  metrics: { lsb: 0, rsb: 0, width: 1000 },
  ...extra,
})

const quadratic = makeLayer('2026-12-01 10:20', {
  metrics: { lsb: 12, rsb: 34, width: 900 },
  verticalMetrics: { height: 1000, origin: 880 },
  color: [1, 0, 0, 1],
  paths: [
    {
      id: 'p0',
      identifier: null,
      closed: true,
      name: 'left < & "right"',
      nodes: [
        { id: 'a', x: 0, y: 0, kind: 'oncurve', segmentType: 'line' },
        { id: 'b', x: 50.5, y: 80, kind: 'offcurve' },
        { id: 'c', x: 90, y: 100, kind: 'offcurve' },
        {
          id: 'd',
          x: 100,
          y: 0,
          kind: 'oncurve',
          segmentType: 'quadratic',
        },
      ],
    },
  ],
  componentRefs: [
    {
      id: 'c0',
      glyphId: 'uni6728',
      x: 10,
      y: 20,
      scaleX: 0.5,
      scaleY: 1,
      rotation: 0,
      xyScale: 0,
      yxScale: 0.25,
      autoAlign: false,
      customData: { slot: 'left' },
    },
  ],
  anchors: [{ id: 'a0', name: 'top', x: 1, y: 2, color: [0, 0.3, 1, 1] }],
  guidelines: [{ id: 'g0', x: 0, y: 40, angle: 12, locked: true, name: 'x' }],
})

const DATA: PersonalData = {
  font: { faultHabits: { markedKinds: ['tinyJog'] } },
  glyphs: {
    uni6728: { color: [0, 0.5, 1, 1], status: 2 },
    B: { color: null },
  },
  backups: { uni6728: [quadratic, makeLayer('2026-12-02 09:00')] },
}

const EMPTY: PersonalData = { font: {}, glyphs: {}, backups: {} }
const NO_FILES = new Map<string, string>()

const write = (data: PersonalData, before: ReadonlyMap<string, string>) =>
  writePersonalFolder(data, before).files

const withBackups = (...layers: GlyphLayerData[]): PersonalData => ({
  ...EMPTY,
  backups: { A: layers },
})

describe('the folder for personal data', () => {
  it('gives back what was written', () => {
    const files = write(DATA, NO_FILES)
    expect([...files.keys()]).toEqual([
      'personal.json',
      'backups/uni6728/1.glif',
      'backups/uni6728/2.glif',
    ])
    const { unread, ...read } = readPersonalFolder(files)
    expect(unread).toEqual([])
    expect(read.font).toEqual(DATA.font)
    expect(read.glyphs).toEqual(DATA.glyphs)

    const [first, second] = read.backups.uni6728!
    expect(second!.id).toBe('2026-12-02 09:00')
    expect(first).toMatchObject({
      ...quadratic,
      paths: [
        {
          closed: true,
          name: 'left < & "right"',
          nodes: quadratic.paths[0]!.nodes.map(({ x, y, kind }) => ({
            x,
            y,
            kind,
          })),
        },
      ],
    })
    expect(first!.paths[0]!.nodes[3]).toMatchObject({
      segmentType: 'quadratic',
    })
  })

  it('writes the same files again when nothing changed', () => {
    const files = write(DATA, NO_FILES)
    expect(write(readPersonalFolder(files), files)).toEqual(files)
  })

  it('writes one line for a glyph, whatever the order', () => {
    const text = write(DATA, NO_FILES).get('personal.json')!
    expect(text).toContain(
      '\n    "uni6728": {"color":[0,0.5,1,1],"status":2}\n'
    )
    const { B, uni6728 } = DATA.glyphs
    expect(
      write({ ...DATA, glyphs: { B: B!, uni6728: uni6728! } }, NO_FILES).get(
        'personal.json'
      )
    ).toBe(text)
  })

  it('leaves no files behind when there is nothing to keep', () => {
    expect(write(EMPTY, NO_FILES).size).toBe(0)
    expect(write(EMPTY, write(DATA, NO_FILES)).size).toBe(0)
  })

  it('keeps the files and numbers of the other backups', () => {
    const [one, two, three] = ['1', '2', '3'].map((id) => makeLayer(id))
    const files = write(withBackups(one!, two!), NO_FILES)
    const next = write(withBackups(two!, three!), files)
    expect([...next.keys()]).toEqual(['backups/A_/2.glif', 'backups/A_/3.glif'])
    expect(next.get('backups/A_/2.glif')).toBe(files.get('backups/A_/2.glif'))
  })

  it('gives glyphs that differ only by case a folder each', () => {
    const data = {
      ...EMPTY,
      backups: { a: [makeLayer('1')], A: [makeLayer('1')] },
    }
    const files = write(data, NO_FILES)
    const names = [...files.keys()].map((path) => path.toLowerCase())
    expect(new Set(names).size).toBe(2)
    expect(Object.keys(readPersonalFolder(files).backups).sort()).toEqual([
      'A',
      'a',
    ])
  })

  it('keeps two backups of the same name apart', () => {
    const files = write(withBackups(makeLayer('1')), NO_FILES)
    const both = new Map(files)
    both.set('backups/A_/2.glif', files.get('backups/A_/1.glif')!)
    const read = readPersonalFolder(both)
    expect(read.backups.A!.map(({ id }) => id)).toEqual(['1', '1 (2)'])
    expect(write(read, both)).toEqual(both)
  })

  it.each([
    '{ "version": 1, "glyphs": {',
    '{"version":2}',
    '{"version":1,"glyphs":[]}',
  ])('does not write over a file that it cannot read: %s', (text) => {
    const before = new Map([['personal.json', text]])
    expect(readPersonalFolder(before).unread).toEqual(['personal.json'])
    const { files, unwritten } = writePersonalFolder(DATA, before)
    expect(files.get('personal.json')).toBe(text)
    expect(unwritten).toEqual(['personal.json'])
    expect(files.has('backups/uni6728/1.glif')).toBe(true)
  })

  it('keeps damaged backups and files of others', () => {
    const before = new Map([
      ['backups/A_/4.glif', '<glyph name="A"'],
      ['backups/A_/notes.txt', 'mine'],
      ['pictures/A.png', ''],
    ])
    expect(readPersonalFolder(before).unread).toEqual(['backups/A_/4.glif'])
    const files = write(withBackups(makeLayer('1')), before)
    for (const [path, text] of before) expect(files.get(path)).toBe(text)
    expect(readPersonalFolder(files).backups.A).toHaveLength(1)
  })

  it('keeps values that a later version added', () => {
    const before = new Map([
      ['personal.json', '{"version":1,"glyphs":{"A":{"later":{"b":1}}}}'],
    ])
    const read = readPersonalFolder(before)
    const values = takePersonal(
      { id: 'A', name: 'A', status: 1 },
      read.glyphs.A
    ).values
    expect(
      readPersonalFolder(write({ ...read, glyphs: { A: values } }, before))
        .glyphs.A
    ).toEqual({ later: { b: 1 }, status: 1 })
  })
})

describe('putting two copies together', () => {
  const withGlyphs = (glyphs: PersonalData['glyphs']) => ({ ...EMPTY, glyphs })

  it('takes the changes of both, glyph by glyph', () => {
    const base = withGlyphs({
      A: { status: 1 },
      B: { status: 1 },
      C: { status: 1 },
    })
    const { merged, lost } = mergePersonal(
      withGlyphs({ A: { status: 2 }, B: { status: 1 } }),
      withGlyphs({
        A: { status: 1, color: null },
        B: { status: 3 },
        C: { status: 1 },
      }),
      base
    )
    expect(merged.glyphs).toEqual({
      A: { status: 2, color: null },
      B: { status: 3 },
    })
    expect(lost).toEqual(EMPTY)
  })

  it('keeps mine and hands back the other when both changed the same', () => {
    const { merged, lost } = mergePersonal(
      withGlyphs({ A: { status: null } }),
      withGlyphs({ A: { status: 2 }, B: { status: 1 } })
    )
    expect(merged.glyphs).toEqual({ A: { status: null }, B: { status: 1 } })
    expect(lost.glyphs).toEqual({ A: { status: 2 } })
  })

  it('keeps the backups of both and does not bring back removed ones', () => {
    const [old, mine, theirs] = ['old', 'mine', 'theirs'].map((id) =>
      makeLayer(id)
    )
    const { merged } = mergePersonal(
      withBackups(mine!),
      withBackups(old!, theirs!),
      withBackups(old!)
    )
    expect(merged.backups.A!.map(({ id }) => id).sort()).toEqual([
      'mine',
      'theirs',
    ])
  })
})

describe('what is personal in a glyph', () => {
  const master = makeLayer('light', { type: 'master' })
  const glyph: GlyphData = {
    id: 'A',
    name: 'A',
    note: 'for everyone',
    color: [1, 0, 0, 1],
    status: 3,
    customData: { other: 1, 'com.kumiko.needsReview': { light: 'x' } },
    layers: {
      light: { ...master, color: [0, 1, 0, 1] },
      bold: makeLayer('bold', { type: 'master' }),
      '1': makeLayer('1'),
    },
    layerOrder: ['light', 'bold', '1'],
  }
  const bare: GlyphData = {
    id: 'A',
    name: 'A',
    note: 'for everyone',
    customData: { other: 1 },
    layers: { light: master, bold: glyph.layers!.bold! },
    layerOrder: ['light', 'bold'],
  }

  it('can be taken out and put back', () => {
    const { values, backups } = takePersonal(glyph)
    expect(putPersonal(bare, values, backups)).toEqual(glyph)
  })

  it('is nothing for a glyph as it was opened', () => {
    expect(takePersonal({ ...bare, color: null, status: null })).toEqual({
      values: {},
      backups: [],
    })
  })

  it('does not call a colour of the font mine before I change it', () => {
    const inFont = { color: glyph.color }
    const shown = { ...bare, ...inFont }
    expect(takePersonal(shown, {}, inFont).values).toEqual({})

    const cleared = takePersonal({ ...bare, color: null }, {}, inFont).values
    expect(cleared).toEqual({ color: null })
    expect(putPersonal(shown, cleared).color).toBeNull()

    expect(takePersonal(shown, cleared, inFont).values).toEqual(inFont)
  })
})
