import type { FontSource, GlyphGuideline } from '@/domain'
import { parseUfoColor, serializeUfoColor } from '@/lib/color/kumikoColor'
import {
  parseGuides,
  reuseUnchangedGuides,
} from '@/lib/fontFormats/guidelineRecords'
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

// Anything may be in a fontinfo.plist. Null for what is not a guide.
const readRawGuide = (raw: unknown, index: number): GlyphGuideline | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const guide = raw as Record<keyof UfoGlyphGuideline, unknown>
  const isNumber = (value: unknown) =>
    value == null || Number.isFinite(value as number)
  const isText = (value: unknown) => value == null || typeof value === 'string'
  const isReadable =
    [guide.x, guide.y, guide.angle].every(isNumber) &&
    [guide.name, guide.color, guide.identifier].every(isText) &&
    (guide.x != null || guide.y != null)
  return isReadable ? parseUfoGuideline(raw as UfoGlyphGuideline, index) : null
}

const listRawGuides = (fontinfo: Plist | null | undefined): unknown[] =>
  Array.isArray(fontinfo?.guidelines) ? fontinfo.guidelines : []

// Nothing for a font without guides, so that its other files stay as they are.
export const readUfoFontGuidelines = (
  fontinfo: Plist | null | undefined
): Pick<FontSource, 'guidelines'> => {
  const guidelines = parseGuides(listRawGuides(fontinfo), readRawGuide)
  return guidelines.length > 0 ? { guidelines } : {}
}

// Undefined guidelines are untouched, an empty list was emptied by the user.
export const writeUfoFontGuidelines = (
  fontinfo: Plist,
  guidelines: GlyphGuideline[] | undefined,
  raws: Plist | null | undefined
): Plist => {
  const readable = readUfoFontGuidelines(raws).guidelines ?? []
  const isUntouched =
    !guidelines || (guidelines.length === 0 && readable.length === 0)
  const value = isUntouched
    ? raws?.guidelines
    : reuseUnchangedGuides(
        guidelines,
        listRawGuides(raws),
        readRawGuide,
        (guide) =>
          Object.fromEntries(
            Object.entries(toUfoGuideline(guide))
              .filter(([, value]) => value != null && value !== '')
              // fontTools sorts them as well.
              .sort(([left], [right]) => (left < right ? -1 : 1))
          )
      )
  const isRemoved = !isUntouched && (value as unknown[]).length === 0
  if (value !== undefined && !isRemoved) {
    return { ...fontinfo, guidelines: value }
  }
  const rest = { ...fontinfo }
  delete rest.guidelines
  return rest
}
