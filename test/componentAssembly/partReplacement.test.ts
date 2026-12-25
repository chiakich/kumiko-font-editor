import { afterEach, describe, expect, it } from 'vitest'
import type { PathData } from '@/domain'
import { getPathsBounds } from '@/lib/components/componentAssembly'
import {
  canShareLayer,
  cutPartFromCharacter,
  cutPartFromDonor,
  findReplaceablePart,
  keepConsistentCuts,
  placePart,
  planPartCopy,
  rankPartDonors,
  splitOutPart,
} from '@/lib/components/partReplacement'
import { findPartSlots, getRadicalForms } from '@/lib/components/radicalForms'
import { parseCompositionLine } from '@/lib/glyph/glyphwikiComposition'
import { drawStroke } from '@/lib/strokes/reshapeStroke'
import { useStore } from '@/store'

const compositions = new Map(
  [
    '休\t亻:12,15,71,186:01\t木:58,14,182,185:02',
    '仕\t亻:13,15,70,186:01\t士:61,19,187,173:j',
    '囚\t囗:20,20,180,180\t人:50,50,150,150',
    '照\t昭:14,14,186,130\t灬:20,140,180,186',
    '昭\t日:20,20,80,180\t召:90,20,180,180',
    '从\t人:10,20,90,185\t人:100,20,190,185',
    '林\t木:10,14,95,185\t木:100,14,190,185',
  ].map((line) => {
    const { target, parts } = parseCompositionLine(line)!
    return [target, parts] as const
  })
)
const matching =
  (...forms: string[]) =>
  (character: string) =>
    forms.includes(character) ? character : null

const frame = { advanceWidth: 1000, verticalBox: { top: 880, bottom: -120 } }

const rect = (
  id: string,
  xMin: number,
  yMin: number,
  xMax: number,
  yMax: number,
  segmentType: 'line' | 'cubic' | 'quadratic' = 'line'
): PathData => ({
  id,
  closed: true,
  nodes: [
    [xMin, yMin],
    [xMax, yMin],
    [xMax, yMax],
    [xMin, yMax],
  ].map(([x, y], index) => ({
    id: `${id}-${index}`,
    x: x!,
    y: y!,
    kind: 'oncurve' as const,
    segmentType,
  })),
})

describe('radical forms', () => {
  it('lists the shapes one radical takes', () => {
    expect(getRadicalForms('亻')).toEqual(['人', '亻', '𠆢'])
    expect(getRadicalForms('木')).toEqual(['木'])
  })

  it('offers both radicals behind an ambiguous form', () => {
    expect(getRadicalForms('阝')).toEqual(['邑', '阝', '阜'])
  })

  it('reports the form a character uses and what surrounds it', () => {
    const [slot] = findPartSlots(compositions, '休', matching('人', '亻'))
    expect(slot).toMatchObject({ form: '亻', box: { x1: 12, x2: 71 } })
    expect(slot!.siblings).toHaveLength(1)
  })

  it('finds a nested part and counts every outer part around it', () => {
    const [slot] = findPartSlots(compositions, '照', matching('日'))
    expect(slot!.box.y2).toBeLessThan(140)
    expect(slot!.siblings).toHaveLength(2)
  })

  it('returns each occurrence of a repeated part', () => {
    expect(findPartSlots(compositions, '林', matching('木'))).toHaveLength(2)
  })
})

describe('cutting and placing a part', () => {
  const slotOf = (character: string, ...forms: string[]) =>
    findPartSlots(compositions, character, matching(...forms))[0]!
  const left = rect('left', 65, -50, 350, 805)
  const right = rect('right', 310, 20, 930, 780)

  it('moves a part without scaling it', () => {
    const donor = { slot: slotOf('仕', '亻'), frame }
    const part = cutPartFromDonor([left, right], donor.slot, frame)!
    expect(part.map((path) => path.id)).toEqual(['left'])
    const placed = getPathsBounds(
      placePart(part, donor, { slot: slotOf('休', '亻'), frame })
    )!
    expect(placed.xMax - placed.xMin).toBe(285)
    expect(placed.xMin).toBeCloseTo(65, 0)
  })

  it('refuses a donor whose parts are merged into one outline', () => {
    const merged = rect('merged', 65, -50, 930, 805)
    expect(cutPartFromDonor([merged], slotOf('仕', '亻'), frame)).toBeNull()
  })

  it('fits the boxes to a font that draws outside of them', () => {
    // Lower than the boxes, with a dot above them.
    const paths = [
      rect('left', 40, -190, 340, 560),
      rect('dot', 150, 600, 230, 660),
      rect('right', 420, -190, 930, 660),
    ]
    const slot = slotOf('仕', '亻')
    expect(cutPartFromDonor(paths, slot, frame)).toBeNull()
    expect(
      cutPartFromCharacter(paths, slot, frame)?.map(({ id }) => id)
    ).toEqual(['left', 'dot'])
    const merged = rect('merged', 65, -50, 930, 805)
    expect(cutPartFromCharacter([merged], slot, frame)).toBeNull()
    expect(cutPartFromCharacter([], slot, frame)).toBeNull()
    const unfinished = [rect('a', 60, 0, 180, 760), rect('b', 200, 0, 340, 760)]
    expect(cutPartFromCharacter(unfinished, slot, frame)).toBeNull()
  })

  it('refuses an empty donor', () => {
    expect(cutPartFromDonor([], slotOf('仕', '亻'), frame)).toBeNull()
  })

  it('keeps what an enclosure surrounds apart from the enclosure', () => {
    const { part } = splitOutPart(
      [rect('box', 100, -20, 900, 780), rect('inner', 260, 140, 740, 620)],
      slotOf('囚', '囗'),
      frame
    )
    expect(part.map((path) => path.id)).toEqual(['box'])
  })

  it('takes only the part out of the glyph being edited', () => {
    const ids = (paths: PathData[]) =>
      findReplaceablePart(paths, slotOf('仕', '亻'), frame)?.map(({ id }) => id)
    expect(ids([left, right])).toEqual(['left'])
    // A shorter form swapped in earlier can still be swapped out.
    expect(ids([rect('person', 60, 200, 340, 640), right])).toEqual(['person'])
    expect(ids([right])).toEqual([])
    expect(ids([])).toEqual([])
  })

  it('takes a hole together with the outline it is cut from', () => {
    const hole = rect('hole', 270, 100, 330, 700)
    hole.nodes.reverse()
    const wide = rect('wide', 80, -20, 480, 780)
    const ids = findReplaceablePart(
      [wide, hole, rect('body', 500, 20, 930, 780)],
      slotOf('仕', '亻'),
      frame
    )?.map(({ id }) => id)
    expect(ids).toEqual(['wide', 'hole'])
  })

  it('leaves content that nearly fills an enclosure in place', () => {
    const paths = [
      rect('box', 100, -20, 900, 780),
      rect('content', 215, 90, 790, 660),
    ]
    const ids = (form: string) =>
      findReplaceablePart(paths, slotOf('囚', form), frame)?.map(({ id }) => id)
    expect(ids('囗')).toEqual(['box'])
    expect(ids('人')).toEqual(['content'])
  })

  it('refuses when an outline belongs to no part', () => {
    const stray = rect('stray', 0, -120, 1000, -100)
    expect(
      findReplaceablePart([left, right, stray], slotOf('仕', '亻'), frame)
    ).toBeNull()
  })

  it('refuses to take a part out of merged strokes', () => {
    const slot = slotOf('仕', '亻')
    const merged = rect('merged', 65, -50, 930, 805)
    expect(findReplaceablePart([merged], slot, frame)).toBeNull()
    expect(findReplaceablePart([merged], slotOf('囚', '囗'), frame)).toBeNull()
    expect(
      findReplaceablePart(
        [rect('box', 100, -20, 900, 780)],
        slotOf('囚', '人'),
        frame
      )
    ).toBeNull()
  })

  it('ranks donors by how closely their slot matches, per form', () => {
    const target = slotOf('休', '亻')
    const ranked = rankPartDonors(
      ['从', '仕'].map((character) => ({
        glyphId: character,
        slots: findPartSlots(compositions, character, matching('人', '亻')),
      })),
      target
    )
    expect(ranked.get('亻')!.map((donor) => donor.glyphId)).toEqual(['仕'])
    expect(ranked.get('人')!.map((donor) => donor.glyphId)).toEqual(['从'])
  })

  it('leaves out donors drawn for a very different slot', () => {
    const wide = findPartSlots(compositions, '照', matching('灬'))[0]!
    const donors = [
      { glyphId: '休', slots: [{ ...slotOf('休', '亻'), form: '灬' }] },
    ]
    expect(rankPartDonors(donors, wide).size).toBe(0)
  })

  it('drops cuts that caught an extra outline', () => {
    const cut = (id: string, count: number) => ({
      id,
      paths: Array.from({ length: count }, () => left),
    })
    const ids = (cuts: Array<{ id: string }>) => cuts.map(({ id }) => id)
    const cuts = [cut('a', 1), cut('b', 2), cut('c', 1)]
    expect(ids(keepConsistentCuts(cuts, null))).toEqual(['a', 'c'])
    expect(ids(keepConsistentCuts([cut('a', 3), cut('b', 1)], 1))).toEqual([
      'b',
    ])
    expect(keepConsistentCuts([], null)).toEqual([])
  })

  it('does not mix cubic and quadratic outlines', () => {
    const cubic = [rect('c', 0, 0, 1, 1, 'cubic')]
    const quadratic = [rect('q', 0, 0, 1, 1, 'quadratic')]
    expect(canShareLayer(cubic, quadratic)).toBe(false)
    expect(canShareLayer(cubic, [left])).toBe(true)
  })
})

describe('copying a part to another glyph', () => {
  const [slot] = findPartSlots(compositions, '休', matching('亻'))
  const [targetSlot] = findPartSlots(compositions, '仕', matching('亻'))
  const part = {
    paths: [rect('ren', 60, -50, 350, 800)],
    slot: slot!,
    frame,
  }
  const planFor = (paths: PathData[]) =>
    planPartCopy(part, { paths, slot: targetSlot!, frame })
  const shi = rect('shi', 305, 15, 935, 785)

  it('puts a missing part where the character needs it', () => {
    const plan = planFor([shi])!
    expect(plan.removed).toEqual([])
    expect(plan.kept).toEqual([shi])
    expect(getPathsBounds(plan.added)).toMatchObject({ yMin: -50, yMax: 800 })
  })

  it('keeps the position of the part it replaces', () => {
    const plan = planFor([rect('ren2', 45, -40, 325, 790), shi])!
    expect(plan.removed.map((path) => path.id)).toEqual(['ren2'])
    const bounds = getPathsBounds(plan.added)!
    expect((bounds.xMin + bounds.xMax) / 2).toBe(185)
    expect((bounds.yMin + bounds.yMax) / 2).toBe(375)
  })

  it('tells glyphs that already have the same shape', () => {
    const plan = planFor([rect('ren2', 45, -40, 335, 810), shi])!
    expect(plan.isUnchanged).toBe(true)
    expect(planFor([shi])!.isUnchanged).toBe(false)
  })

  it('trusts only parts of about the same size', () => {
    const similar = planFor([rect('ren2', 45, -40, 325, 790), shi])!
    expect(similar.isClear).toBe(true)
    const wide = { ...part, paths: [rect('ren', 60, -50, 600, 800)] }
    const target = [rect('ren2', 45, -40, 325, 790), shi]
    expect(
      planPartCopy(wide, { paths: target, slot: targetSlot!, frame })!.isClear
    ).toBe(false)
  })

  it('does not trust a gap in an unfinished glyph', () => {
    expect(planFor([shi])!.isClear).toBe(true)
    expect(planFor([])!.isClear).toBe(false)
    expect(planFor([rect('centred', 320, -50, 640, 800)])?.isClear).not.toBe(
      true
    )
  })

  // The long stroke of another part, drawn where 亻 belongs.
  const drawn = (id: string, x: number, top = 800, bottom = -60) =>
    drawStroke(
      { id, closed: true, nodes: [] },
      {
        line: [
          { kind: 'oncurve', x, y: top },
          { kind: 'oncurve', x, y: bottom },
        ],
        weight: { x: 60, y: 60 },
        cut: 'square',
        startWeight: 100,
        endWeight: 100,
      },
      'cubic'
    )!
  const threeDots = {
    ...part,
    paths: [
      rect('one', 60, 600, 350, 800),
      rect('two', 60, 300, 350, 500),
      rect('three', 60, -50, 350, 200),
    ],
  }

  it('keeps a stroke that was drawn for another part', () => {
    const target = { paths: [drawn('long', 200), shi], frame }
    const plan = planPartCopy(threeDots, { ...target, slot: targetSlot! })!
    expect(plan.removed).toEqual([])
    expect(plan.kept.map(({ id }) => id)).toEqual(['long', 'shi'])
    expect(plan.isClear).toBe(false)
    // One contour in place of one, but nothing like it.
    expect(planFor(target.paths)!.removed).toEqual([])
  })

  it('asks for a look where the same part is there in fewer strokes', () => {
    const paths = [drawn('a', 80), drawn('b', 330), shi]
    const plan = planPartCopy(threeDots, { paths, slot: targetSlot!, frame })!
    expect(plan.removed).toEqual([])
    expect(plan.added).toHaveLength(3)
    expect(plan.isClear).toBe(false)
  })

  it('replaces a part that was drawn stroke by stroke', () => {
    const paths = [
      drawn('a', 80),
      drawn('b', 200, 700),
      drawn('c', 330, 800),
      shi,
    ]
    const plan = planPartCopy(threeDots, { paths, slot: targetSlot!, frame })!
    expect(plan.removed.map(({ id }) => id)).toEqual(['a', 'b', 'c'])
    expect(
      planFor([rect('merged', 60, -50, 330, 800), shi])!.removed
    ).toHaveLength(1)
  })

  it('leaves out glyphs whose strokes are merged', () => {
    expect(planFor([rect('merged', 60, -50, 935, 805)])).toBeNull()
  })
})

describe('replacePaths', () => {
  afterEach(() => useStore.getState().closeProjectState())

  it('swaps outlines in one undo step with fresh ids', () => {
    const metrics = { width: 1000, lsb: 0, rsb: 0 }
    useStore.getState().loadProjectState('p', 'P', {
      glyphs: {
        a: {
          id: 'a',
          name: 'a',
          paths: [rect('old', 0, 0, 10, 10), rect('kept', 20, 0, 30, 10)],
          components: [],
          componentRefs: [],
          metrics,
        } as never,
      },
    })
    useStore.temporal.getState().clear()
    const pathIds = () =>
      Object.values(
        useStore.getState().fontData!.glyphs.a!.layers!
      )[0]!.paths.map((path) => path.id)

    useStore.getState().replacePaths('a', ['old'], [rect('kept', 0, 0, 5, 5)])
    expect(pathIds()).toHaveLength(2)
    expect(new Set(pathIds()).size).toBe(2)
    expect(pathIds()).not.toContain('old')
    expect(useStore.getState().dirtyGlyphIds).toEqual(['a'])

    useStore.temporal.getState().undo()
    expect(pathIds()).toEqual(['old', 'kept'])
  })
})
