import type { FontSource, GlyphGuideline } from '@/domain'
import { parseUfoColor, serializeUfoColor } from '@/lib/color/kumikoColor'
import { reuseUnchangedGuides } from '@/lib/fontFormats/guidelineRecords'
import type { UfoGlyphGuideline } from '@/lib/fontFormats/ufoTypes'

type Plist = Record<string, unknown>

// UFO cannot say that a guide is locked. This is how glyphsLib writes it.
const LOCKED_SUFFIX = ' [locked]'

const readOnlyAxis = (guide: GlyphGuideline) =>
  (guide.sourceData?.ufo as { onlyAxis?: 'x' | 'y' } | undefined)?.onlyAxis

export const parseUfoGuideline = (
  guide: UfoGlyphGuideline,
  index: number
): GlyphGuideline => {
  const isShort = guide.angle == null && (guide.x == null) !== (guide.y == null)
  const onlyAxis = guide.x == null ? 'y' : 'x'
  const isLocked = guide.name?.endsWith(LOCKED_SUFFIX) ?? false
  const name = isLocked
    ? guide.name!.slice(0, -LOCKED_SUFFIX.length)
    : guide.name
  return {
    id: guide.identifier ?? `g${index}`,
    identifier: guide.identifier,
    x: guide.x ?? 0,
    y: guide.y ?? 0,
    angle: guide.angle ?? (isShort && onlyAxis === 'x' ? 90 : 0),
    locked: isLocked,
    name: name || undefined,
    color: parseUfoColor(guide.color),
    ...(isShort ? { sourceData: { ufo: { onlyAxis } } } : {}),
  }
}

export const toUfoGuideline = (guide: GlyphGuideline): UfoGlyphGuideline => {
  const onlyAxis = readOnlyAxis(guide)
  const isShort =
    (onlyAxis === 'x' && guide.angle === 90) ||
    (onlyAxis === 'y' && guide.angle === 0)
  const isInRange = guide.angle >= 0 && guide.angle <= 360
  return {
    x: isShort && onlyAxis === 'y' ? null : guide.x,
    y: isShort && onlyAxis === 'x' ? null : guide.y,
    angle: isShort
      ? null
      : isInRange
        ? guide.angle
        : ((guide.angle % 360) + 360) % 360,
    name: guide.locked
      ? `${guide.name ?? ''}${LOCKED_SUFFIX}`
      : (guide.name ?? null),
    color: serializeUfoColor(guide.color),
    identifier: guide.identifier ?? null,
  }
}

const listRawGuides = (fontinfo: Plist | null | undefined) =>
  Array.isArray(fontinfo?.guidelines)
    ? (fontinfo.guidelines as UfoGlyphGuideline[])
    : []

// Nothing for a font without guides, so that its other files stay as they are.
export const readUfoFontGuidelines = (
  fontinfo: Plist | null | undefined
): Pick<FontSource, 'guidelines'> => {
  const raws = listRawGuides(fontinfo)
  return raws.length > 0 ? { guidelines: raws.map(parseUfoGuideline) } : {}
}

export const writeUfoFontGuidelines = (
  fontinfo: Plist,
  guidelines: GlyphGuideline[] | undefined,
  raws: Plist | null | undefined
): Plist => {
  const list = guidelines
    ? reuseUnchangedGuides(
        guidelines,
        listRawGuides(raws),
        parseUfoGuideline,
        (guide) =>
          Object.fromEntries(
            Object.entries(toUfoGuideline(guide))
              .filter(([, value]) => value != null && value !== '')
              // fontTools sorts them as well.
              .sort(([left], [right]) => (left < right ? -1 : 1))
          )
      )
    : listRawGuides(raws)
  if (list.length > 0) return { ...fontinfo, guidelines: list }
  const rest = { ...fontinfo }
  delete rest.guidelines
  return rest
}
