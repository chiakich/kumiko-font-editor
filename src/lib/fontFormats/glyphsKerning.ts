import type { OpenStepValue } from '@/lib/fontFormats/glyphsDocument'
import {
  buildKerningGroupMaps,
  getMasterKerningPairs,
} from '@/lib/kerning/resolveKerning'
import type { GlyphSelector } from '@/lib/openTypeFeatures'
import type { FontData, KerningGroup, KerningPair } from '@/domain'

type Raw = Record<string, unknown>
type Side = KerningGroup['side']
type KerningFields = Pick<
  FontData,
  'kerningGroups' | 'kerningPairs' | 'kerningPairsByMaster'
>

// The left glyph of a pair kerns with the group of its right side.
const GLYPH_FIELDS = {
  left: { 2: 'rightKerningGroup', 3: 'kernRight' },
  right: { 2: 'leftKerningGroup', 3: 'kernLeft' },
} as const
const CLASS_PREFIX = { left: '@MMK_L_', right: '@MMK_R_' }
// The same ids as in a UFO, so that a project can be exported as one.
const GROUP_ID_PREFIX = { left: 'public.kern1.', right: 'public.kern2.' }
const SIDES: Side[] = ['left', 'right']

const asRecord = (value: unknown): Raw =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Raw)
    : {}

const readGroupName = (glyph: Raw, side: Side) => {
  const name = glyph[GLYPH_FIELDS[side][3]] ?? glyph[GLYPH_FIELDS[side][2]]
  return name === undefined || name === null ? '' : String(name)
}

export const readGlyphsKerning = (
  document: Raw,
  rawGlyphs: Raw[],
  masterIds: string[]
): KerningFields => {
  const groups = new Map<string, KerningGroup>()
  const getGroup = (side: Side, name: string) => {
    const id = `${GROUP_ID_PREFIX[side]}${name}`
    const group = groups.get(id) ?? { id, side, name, glyphs: [] }
    groups.set(id, group)
    return group
  }
  for (const glyph of rawGlyphs) {
    for (const side of SIDES) {
      const name = readGroupName(glyph, side)
      const glyphName = String(glyph.glyphname ?? glyph.name)
      if (name) getGroup(side, name).glyphs.push(glyphName)
    }
  }

  const toSelector = (side: Side, key: string): GlyphSelector =>
    key.startsWith(CLASS_PREFIX[side])
      ? {
          kind: 'class',
          classId: getGroup(side, key.slice(CLASS_PREFIX[side].length)).id,
        }
      : { kind: 'glyph', glyph: key }
  const byMaster = asRecord(document.kerningLTR ?? document.kerning)
  const readPairs = (masterId: string): KerningPair[] =>
    Object.entries(asRecord(byMaster[masterId])).flatMap(([left, seconds]) =>
      Object.entries(asRecord(seconds)).flatMap(([right, raw]) => {
        const value = Number(raw)
        return Number.isFinite(value)
          ? [
              {
                id: `glyphs:${left}:${right}`,
                left: toSelector('left', left),
                right: toSelector('right', right),
                value,
              },
            ]
          : []
      })
    )

  const [defaultPairs = [], ...otherPairs] = masterIds.map(readPairs)
  if (groups.size === 0 && ![defaultPairs, ...otherPairs].some((p) => p.length))
    return {}
  return {
    kerningGroups: [...groups.values()],
    kerningPairs: defaultPairs,
    ...(otherPairs.length > 0 && {
      kerningPairsByMaster: Object.fromEntries(
        otherPairs.map((pairs, index) => [masterIds[index + 1], pairs])
      ),
    }),
  }
}

export type GlyphsKerningGroupFields = (
  glyphId: string,
  source: Raw
) => Record<string, string | undefined>

// The fields of a glyph that say which groups it kerns with.
export const makeGlyphsKerningGroupFields = (
  fontData: KerningFields,
  formatVersion: 2 | 3
): GlyphsKerningGroupFields => {
  const maps = buildKerningGroupMaps(fontData.kerningGroups)
  const groupByGlyph = {
    left: maps.leftGroupByGlyph,
    right: maps.rightGroupByGlyph,
  }
  return (glyphId, source) =>
    Object.fromEntries(
      SIDES.flatMap((side) => {
        const name = fontData.kerningGroups
          ? groupByGlyph[side].get(glyphId)?.name
          : readGroupName(source, side)
        const fields = GLYPH_FIELDS[side]
        return [
          [fields[2], undefined],
          [fields[3], undefined],
          [fields[formatVersion], name?.replace(/^@/, '') || undefined],
        ]
      })
    )
}

export const buildGlyphsKerning = (
  fontData: KerningFields,
  masterIds: string[]
): Record<string, OpenStepValue> => {
  const { groupByReference } = buildKerningGroupMaps(fontData.kerningGroups)
  const toKey = (side: Side, selector: GlyphSelector) => {
    if (selector.kind === 'glyph') return selector.glyph
    const group = groupByReference.get(selector.classId)
    return group && `${CLASS_PREFIX[side]}${group.name.replace(/^@/, '')}`
  }
  return Object.fromEntries(
    masterIds.flatMap((masterId) => {
      const kerning: Record<string, Record<string, number>> = {}
      for (const pair of getMasterKerningPairs(fontData, masterId)) {
        const left = toKey('left', pair.left)
        const right = toKey('right', pair.right)
        if (!left || !right) continue
        kerning[left] ??= {}
        // The editor uses the first of two equal pairs.
        kerning[left][right] ??= pair.value
      }
      return Object.keys(kerning).length > 0 ? [[masterId, kerning]] : []
    })
  )
}
