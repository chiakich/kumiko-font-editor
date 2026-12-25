// In-memory holder for a user-loaded reference font. Renders a single
// character behind the editing glyph for tracing (補字 workflow). The bytes
// are persisted per-project in IndexedDB (see referenceFontPersistence); this
// module just holds the parsed font for the current session.

import type opentype from 'opentype.js'
import { parseOpenType } from '@/lib/fontFormats/parseOpenType'

interface LoadedReferenceFont {
  name: string
  font: opentype.Font
  unitsPerEm: number
  fontBytes: ArrayBuffer
}

let loaded: LoadedReferenceFont | null = null

const languageCandidates = (locale?: string | null) => {
  const normalized = locale?.replace(/_/g, '-')
  const lower = normalized?.toLowerCase()
  const candidates = new Set<string>()
  if (normalized) {
    candidates.add(normalized)
  }
  if (lower) {
    candidates.add(lower)
  }

  const language = lower?.split('-')[0]
  if (language === 'zh') {
    if (
      lower?.includes('hant') ||
      lower?.includes('tw') ||
      lower?.includes('hk') ||
      lower?.includes('mo')
    ) {
      candidates.add('zh-Hant')
      candidates.add('zh-TW')
    } else {
      candidates.add('zh-Hans')
      candidates.add('zh-CN')
    }
    candidates.add('zh')
  } else if (language) {
    candidates.add(language)
  }

  candidates.add('en')
  candidates.add('en-US')
  candidates.add('en-GB')
  return [...candidates]
}

const getLocalizedValue = (
  localized: Record<string, string> | undefined,
  locale?: string | null
) => {
  if (!localized) {
    return undefined
  }
  const entries = Object.entries(localized)
  const byLowerKey = new Map(
    entries.map(([key, value]) => [key.toLowerCase(), value])
  )
  for (const candidate of languageCandidates(locale)) {
    const value = byLowerKey.get(candidate.toLowerCase())
    if (value) {
      return value
    }
  }
  return entries[0]?.[1]
}

const getLocalizedFontName = (font: opentype.Font, locale?: string | null) => {
  const names = font.names as unknown as Record<
    string,
    Record<string, string> | Record<string, Record<string, string>> | undefined
  >
  for (const key of ['preferredFamily', 'fontFamily', 'fullName']) {
    const directValue = getLocalizedValue(
      names[key] as Record<string, string> | undefined,
      locale
    )
    if (directValue) {
      return directValue
    }

    for (const platform of ['unicode', 'windows', 'macintosh']) {
      const platformNames = names[platform] as
        | Record<string, Record<string, string> | undefined>
        | undefined
      const platformValue = getLocalizedValue(platformNames?.[key], locale)
      if (platformValue) {
        return platformValue
      }
    }

    for (const platformNames of Object.values(names)) {
      if (!platformNames || typeof platformNames !== 'object') {
        continue
      }
      const nestedValue = getLocalizedValue(
        (platformNames as Record<string, Record<string, string> | undefined>)[
          key
        ],
        locale
      )
      if (nestedValue) {
        return nestedValue
      }
    }
  }
  return undefined
}

// Parse font bytes into the holder and return a display name. `fallbackName`
// is used when the font has no family name (e.g. derived from a file name).
export function loadReferenceFontFromBytes(
  buffer: ArrayBuffer,
  fallbackName?: string,
  locale?: string | null
): string {
  const font = parseOpenType(buffer)
  const name = getLocalizedFontName(font, locale) ?? fallbackName ?? 'Reference'
  loaded = { name, font, unitsPerEm: font.unitsPerEm, fontBytes: buffer }
  return name
}

export function clearReferenceFont(): void {
  loaded = null
}

export function hasReferenceFont(): boolean {
  return loaded !== null
}

export function getReferenceFontBytes(): ArrayBuffer | null {
  return loaded?.fontBytes.slice(0) ?? null
}

// Where buildReferenceCharPath puts the ink of `char`.
export function getReferenceCharBounds(
  char: string,
  targetUnitsPerEm: number,
  advanceWidth: number
) {
  const glyph = loaded?.font.charToGlyph(char)
  if (!loaded || !glyph || glyph.index === 0) {
    return null
  }
  const scale = targetUnitsPerEm / loaded.unitsPerEm
  const { x1, y1, x2, y2 } = glyph.getBoundingBox()
  const halfWidth = ((x2 - x1) / 2) * scale
  return {
    xMin: advanceWidth / 2 - halfWidth,
    yMin: y1 * scale,
    xMax: advanceWidth / 2 + halfWidth,
    yMax: y2 * scale,
  }
}

// Build a fill Path2D for `char`, scaled to `targetUnitsPerEm` and expressed in
// font units (y-up) to match the editor's per-glyph coordinate space. Returns
// null when no font is loaded or the character is absent from the font.
//
// When `advanceWidth` is given, the glyph is centred horizontally within that
// width by its ink bounding box (sidebearings differ between fonts, so origin
// alignment would look off-centre). The vertical position is left on the
// baseline so it stays aligned for tracing.
export function buildReferenceCharPath(
  char: string,
  targetUnitsPerEm: number,
  advanceWidth?: number
): Path2D | null {
  if (!loaded || !char) {
    return null
  }
  const glyph = loaded.font.charToGlyph(char)
  // index 0 is .notdef — the character is not present in the reference font.
  if (!glyph || glyph.index === 0) {
    return null
  }
  const commands = glyph.path?.commands
  if (!commands || commands.length === 0) {
    return null
  }
  const scale = targetUnitsPerEm / loaded.unitsPerEm
  let offsetX = 0
  if (advanceWidth !== undefined) {
    const bbox = glyph.getBoundingBox()
    const inkCenterX = ((bbox.x1 + bbox.x2) / 2) * scale
    offsetX = advanceWidth / 2 - inkCenterX
  }
  const x = (value: number) => value * scale + offsetX
  const y = (value: number) => value * scale
  const path = new Path2D()
  for (const command of commands) {
    switch (command.type) {
      case 'M':
        path.moveTo(x(command.x), y(command.y))
        break
      case 'L':
        path.lineTo(x(command.x), y(command.y))
        break
      case 'C':
        path.bezierCurveTo(
          x(command.x1),
          y(command.y1),
          x(command.x2),
          y(command.y2),
          x(command.x),
          y(command.y)
        )
        break
      case 'Q':
        path.quadraticCurveTo(
          x(command.x1),
          y(command.y1),
          x(command.x),
          y(command.y)
        )
        break
      case 'Z':
        path.closePath()
        break
    }
  }
  return path
}
