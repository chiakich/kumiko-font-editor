// A path that does not exist fails the build.
import woff2WasmUrl from '../../../node_modules/fonteditor-core/woff2/woff2.wasm?url'
import opentype from 'opentype.js'
import {
  compileManagedFontFeatures,
  createFontFingerprint,
  extractBinaryFeatures,
} from '@/lib/openTypeFeatures'
import type {
  FontData,
  FontInfo,
  GlyphData,
  PathData,
  PathNode,
  PathSegmentType,
} from '@/domain'
import { addImpliedPoints } from '@/domain/impliedPoints'
// Leaf module rather than the src/store barrel: see the note in ufoFormat.
import {
  getNodeSegmentType,
  isOffCurveNode,
  isOnCurveNode,
} from '@/domain/glyphGeometry'
import { parseOpenType } from '@/lib/fontFormats/parseOpenType'
import { parseLegacyKernPairs } from '@/lib/fontFormats/legacyKernImport'
import { activeLayer } from '@/domain/glyphLayer'
import {
  getComponentMatrix,
  isIdentityComponentMatrix,
  type ComponentMatrix,
} from '@/domain/componentTransform'
import type { ProjectSourceFormat } from '@/lib/project/projectFormats'
import { normalizeUnicodeHex } from '@/lib/project/unicode'
import {
  makeCmapTable,
  replaceFontTables,
  unpackWoff,
} from '@/lib/fontFormats/cmapTable'
import {
  getDefaultVerticalOrigin,
  getVerticalPlace,
  isSetVertically,
  makeVerticalTables,
  readVerticalMetrics,
} from '@/lib/fontFormats/verticalMetrics'
import {
  MAX_FONT_GLYPHS,
  needsCidKeys,
  toCidKeyedFont,
  withoutGlyphNames,
} from '@/lib/fontFormats/cidKeyedFont'
import {
  getExportStyleName,
  getPostScriptStyleName,
  makeInfoTables,
  type ExportStyle,
} from '@/lib/fontFormats/fontInfoTables'
import {
  makeTrueTypeOutline,
  toTrueTypeFont,
} from '@/lib/fontFormats/trueTypeOutlines'
import { getGlyphUnicodes } from '@/lib/glyph/glyphUnicode'
import {
  toCffCommands,
  unpackOutline,
  type PackedOutline,
} from '@/lib/overlaps/outlineBatch'

export type BinaryFontExportFormat = 'ttf' | 'otf' | 'woff' | 'woff2'

const loadFontEditorCore = async () => (await import('fonteditor-core')).default

const toExactArrayBuffer = (buffer: ArrayBuffer | Uint8Array) => {
  if (buffer instanceof ArrayBuffer) {
    return buffer
  }
  return buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength
  ) as ArrayBuffer
}

const ensureWoff2Ready = async () => {
  const fonteditorCore = await loadFontEditorCore()
  if (!fonteditorCore.woff2.isInited()) {
    // init() never settles without a real wasm file, and the host answers with
    // its start page for a file that is missing.
    const wasm = await fetch(woff2WasmUrl)
      .then((response) => response.arrayBuffer())
      .catch(() => null)
    if (!wasm || !WebAssembly.validate(wasm)) {
      throw new Error('無法載入 WOFF2 轉換程式，請確認網路連線後再試一次。')
    }
    const url = URL.createObjectURL(
      new Blob([wasm], { type: 'application/wasm' })
    )
    await fonteditorCore.woff2.init(url)
    URL.revokeObjectURL(url)
  }
  return fonteditorCore
}

const toUnicodeString = (unicode: number | undefined) => {
  if (unicode === undefined) return null
  return normalizeUnicodeHex(unicode)
}

const createNode = (
  x: number,
  y: number,
  kind: PathNode['kind'],
  idx: number
): PathNode => ({
  id: `n${idx.toString(36)}`,
  x,
  y,
  kind,
})

const createOnCurveNode = (
  x: number,
  y: number,
  segmentType: PathSegmentType,
  idx: number
): PathNode => ({
  id: `n${idx.toString(36)}`,
  x,
  y,
  kind: 'oncurve',
  segmentType,
})

const NOTDEF = '.notdef'
// What earlier versions called it on import when a font has no glyph names.
const UNNAMED_NOTDEF = 'glyph-0'

const getGlyphName = (font: opentype.Font, glyph: opentype.Glyph) => {
  const name: unknown = glyph.name
  if (typeof name === 'string') return name
  // opentype.js leaves the number when the font lists its CIDs one by one.
  return typeof name === 'number' &&
    (font as unknown as { isCIDFont?: boolean }).isCIDFont
    ? `cid${String(name).padStart(5, '0')}`
    : undefined
}

const toGlyphId = (font: opentype.Font, idx: number) => {
  if (idx === 0) return NOTDEF
  const glyph = font.glyphs.get(idx)
  const ownName = getGlyphName(font, glyph)
  // Features cannot name a glyph such as "alef;".
  const name = ownName?.replace(/[^\w.-]/g, '_').replace(/^(?=[\d-])/, '_')
  if (name && (name === ownName || /[A-Za-z0-9]/.test(name))) return name
  if (glyph.unicode !== undefined)
    return `uni${glyph.unicode.toString(16).toUpperCase().padStart(4, '0')}`
  return `glyph-${idx}`
}

const listGlyphIds = (font: opentype.Font) => {
  const names = Array.from({ length: font.glyphs.length }, (_, idx) =>
    toGlyphId(font, idx)
  )
  const taken = new Set(names)
  const used = new Set<string>()
  // Two glyphs of a font can have the same name.
  return names.map((name) => {
    let id = name
    for (let copy = 1; used.has(id); copy += 1) {
      const candidate = `${name}.${copy}`
      if (!taken.has(candidate)) id = candidate
    }
    used.add(id)
    return id
  })
}

const toLineMetric = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? { value } : undefined

const getOpenTypeOs2Table = (font: opentype.Font) =>
  (font as unknown as { tables?: { os2?: Record<string, unknown> } }).tables
    ?.os2

const buildLineMetricsFromOpenTypeFont = (font: opentype.Font) => {
  const os2 = getOpenTypeOs2Table(font)
  const lineMetricsHorizontalLayout = {
    ascender: toLineMetric(os2?.sTypoAscender ?? font.ascender),
    // Some fonts leave out the minus sign here.
    descender: toLineMetric(
      Number(os2?.sTypoDescender) > 0
        ? font.descender
        : (os2?.sTypoDescender ?? font.descender)
    ),
    xHeight: toLineMetric(os2?.sxHeight),
    capHeight: toLineMetric(os2?.sCapHeight),
  }
  const presentMetrics = Object.fromEntries(
    Object.entries(lineMetricsHorizontalLayout).filter(([, metric]) =>
      Boolean(metric)
    )
  ) as NonNullable<FontData['lineMetricsHorizontalLayout']>

  return Object.keys(presentMetrics).length > 0 ? presentMetrics : undefined
}

type OpenTypeNameTable = Record<string, Record<string, opentype.LocalizedName>>

const getLocalizedValue = (localized: opentype.LocalizedName | undefined) => {
  if (!localized) {
    return undefined
  }
  return (
    localized.en ??
    localized['en-US'] ??
    localized['en-GB'] ??
    Object.values(localized)[0] ??
    undefined
  )
}

const getLocalizedName = (font: opentype.Font, ...keys: string[]) => {
  const names = font.names as unknown as OpenTypeNameTable
  for (const key of keys) {
    const englishName = font.getEnglishName(key)
    if (englishName) {
      return englishName
    }

    for (const platform of ['unicode', 'windows', 'macintosh']) {
      const value = getLocalizedValue(names[platform]?.[key])
      if (value) {
        return value
      }
    }

    for (const platformNames of Object.values(names)) {
      const value = getLocalizedValue(platformNames[key])
      if (value) {
        return value
      }
    }
  }
  return undefined
}

const cloneNameRecords = (font: opentype.Font) =>
  JSON.parse(JSON.stringify(font.names)) as OpenTypeNameTable

const mergeLocalizedNames = (nameRecords: OpenTypeNameTable) => {
  const merged: Record<string, Record<string, string>> = {}
  for (const platform of ['macintosh', 'unicode', 'windows']) {
    for (const [nameKey, localized] of Object.entries(
      nameRecords[platform] ?? {}
    )) {
      merged[nameKey] = {
        ...(merged[nameKey] ?? {}),
        ...localized,
      }
    }
  }
  return merged
}

const readVendorId = (font: opentype.Font) => {
  const { achVendID } = getOpenTypeOs2Table(font) ?? {}
  return typeof achVendID === 'string'
    ? achVendID.replace(/\0/g, '').trim() || undefined
    : undefined
}

const listBits = (value: number) =>
  Array.from({ length: 16 }, (_, bit) => bit).filter(
    (bit) => value & (1 << bit)
  )

const readFontInfoNumbers = (font: opentype.Font): FontInfo['customData'] => {
  const tables = font.tables as unknown as Record<
    string,
    Record<string, number | undefined> | undefined
  >
  const { hhea = {}, post = {}, os2 } = tables
  if (!os2) return {}
  const panose = os2.panose as unknown as number[] | undefined
  const familyClass = (os2.sFamilyClass ?? 0) & 0xffff
  // Bold, italic and regular follow from the style.
  const selection = listBits(os2.fsSelection ?? 0).filter(
    (bit) => ![0, 5, 6].includes(bit)
  )
  const isOwnLine =
    hhea.ascender !== os2.sTypoAscender || hhea.descender !== os2.sTypoDescender
  const numbers = {
    openTypeOS2WeightClass: os2.usWeightClass || undefined,
    openTypeOS2WidthClass: os2.usWidthClass || undefined,
    openTypeOS2Type: listBits(os2.fsType ?? 0),
    openTypeOS2Selection: selection.length > 0 ? selection : undefined,
    openTypeOS2FamilyClass: familyClass
      ? [familyClass >> 8, familyClass & 0xff]
      : undefined,
    openTypeOS2Panose: panose?.some(Boolean) ? panose : undefined,
    openTypeOS2TypoLineGap: os2.sTypoLineGap || undefined,
    openTypeOS2WinAscent: os2.usWinAscent || undefined,
    openTypeOS2WinDescent: os2.usWinAscent ? os2.usWinDescent : undefined,
    openTypeHheaAscender: isOwnLine ? hhea.ascender : undefined,
    openTypeHheaDescender: isOwnLine ? hhea.descender : undefined,
    openTypeHheaLineGap: hhea.lineGap || undefined,
    postscriptUnderlinePosition: post.underlineThickness
      ? post.underlinePosition
      : undefined,
    postscriptUnderlineThickness: post.underlineThickness || undefined,
    italicAngle: post.italicAngle || undefined,
  }
  return Object.fromEntries(
    Object.entries(numbers).filter(
      (entry): entry is [string, number | number[]] => entry[1] !== undefined
    )
  )
}

const buildFontInfoFromOpenTypeFont = (font: opentype.Font): FontInfo => {
  const openTypeNameRecords = cloneNameRecords(font)
  const versionText = getLocalizedName(font, 'version')
  const versionMatch = versionText?.match(/(\d+)(?:\.(\d+))?/)
  const fullName = getLocalizedName(font, 'fullName')

  return {
    familyName: getLocalizedName(font, 'preferredFamily', 'fontFamily'),
    copyright: getLocalizedName(font, 'copyright'),
    trademark: getLocalizedName(font, 'trademark'),
    description: getLocalizedName(font, 'description'),
    designer: getLocalizedName(font, 'designer'),
    designerURL: getLocalizedName(font, 'designerURL'),
    manufacturer: getLocalizedName(font, 'manufacturer'),
    manufacturerURL: getLocalizedName(font, 'manufacturerURL'),
    licenseDescription: getLocalizedName(font, 'license'),
    licenseInfoURL: getLocalizedName(font, 'licenseURL'),
    versionMajor: versionMatch
      ? Number.parseInt(versionMatch[1], 10)
      : undefined,
    versionMinor: versionMatch?.[2]
      ? Number.parseInt(versionMatch[2], 10)
      : undefined,
    sampleText: getLocalizedName(font, 'sampleText'),
    vendorID: readVendorId(font),
    localizedNames: mergeLocalizedNames(openTypeNameRecords),
    openTypeNameRecords,
    customData: {
      ...readFontInfoNumbers(font),
      ...(versionText ? { openTypeNameVersion: versionText } : {}),
      ...(fullName ? { openTypeNameCompatibleFullName: fullName } : {}),
    },
  }
}

const buildBinarySourceData = (format: BinaryFontExportFormat) => {
  return {
    binary: {
      format,
      repoPath: null,
    },
  }
}

const getGlyphXBounds = (glyph: opentype.Glyph) => {
  const bounds = glyph.getBoundingBox()
  if (bounds.isEmpty()) {
    return null
  }

  return {
    xMin: bounds.x1,
    xMax: bounds.x2,
  }
}

const getInkTop = (glyph: opentype.Glyph) => {
  const { commands } = glyph.path as opentype.Path
  return commands.length > 0
    ? (glyph.yMax ?? glyph.getBoundingBox().y2)
    : undefined
}

const buildGlyphMetrics = (glyph: opentype.Glyph, width: number) => {
  const bounds = getGlyphXBounds(glyph)
  const lsb = Math.round(glyph.leftSideBearing ?? bounds?.xMin ?? 0)
  const rsb = Math.round(bounds ? width - bounds.xMax : width - lsb)

  return { lsb, rsb, width }
}

const contourToPath = (
  commands: opentype.PathCommand[],
  contourIndex: number
): PathData | null => {
  const nodes: PathNode[] = []
  let closed = false
  // Use a running counter so node ids stay unique within the contour; deriving
  // ids from the command index times a per-type multiplier collides when L/C/Q
  // commands are mixed (e.g. (index 4 as C) -> 12 vs (index 12 as L) -> 12).
  let nodeIndex = 0
  const pushOffCurve = (x: number, y: number) => {
    nodes.push(createNode(x, y, 'offcurve', contourIndex * 10000 + nodeIndex))
    nodeIndex += 1
  }
  const pushOnCurve = (x: number, y: number, segmentType: PathSegmentType) => {
    nodes.push(
      createOnCurveNode(x, y, segmentType, contourIndex * 10000 + nodeIndex)
    )
    nodeIndex += 1
  }
  commands.forEach((cmd) => {
    if (cmd.type === 'Z') {
      closed = true
      return
    }
    if (cmd.type === 'M' || cmd.type === 'L') {
      pushOnCurve(cmd.x ?? 0, cmd.y ?? 0, 'line')
      return
    }
    if (cmd.type === 'Q') {
      pushOffCurve(cmd.x1 ?? 0, cmd.y1 ?? 0)
      pushOnCurve(cmd.x ?? 0, cmd.y ?? 0, 'quadratic')
      return
    }
    if (cmd.type === 'C') {
      pushOffCurve(cmd.x1 ?? 0, cmd.y1 ?? 0)
      pushOffCurve(cmd.x2 ?? 0, cmd.y2 ?? 0)
      pushOnCurve(cmd.x ?? 0, cmd.y ?? 0, 'cubic')
    }
  })

  if (nodes.length === 0) return null
  return { id: `p${contourIndex.toString(36)}`, nodes, closed }
}

interface TrueTypeRawPoint {
  x: number
  y: number
  onCurve: boolean
  lastPointOfContour?: boolean
}

const splitTrueTypeContours = (points: TrueTypeRawPoint[]) => {
  const contours: TrueTypeRawPoint[][] = []
  let current: TrueTypeRawPoint[] = []
  for (const point of points) {
    current.push(point)
    if (point.lastPointOfContour) {
      contours.push(current)
      current = []
    }
  }
  if (current.length > 0) {
    contours.push(current)
  }
  return contours
}

// TrueType stores quadratic splines with the on-curve point between two
// off-curve controls left implicit (their midpoint). Materialize those implied
// on-curve points, including the one wrapping the last control back to the first.
const insertImpliedOnCurvePoints = (
  points: TrueTypeRawPoint[]
): TrueTypeRawPoint[] => {
  const result: TrueTypeRawPoint[] = []
  for (let i = 0; i < points.length; i += 1) {
    const current = points[i]
    const next = points[(i + 1) % points.length]
    result.push(current)
    if (!current.onCurve && !next.onCurve) {
      result.push({
        x: (current.x + next.x) / 2,
        y: (current.y + next.y) / 2,
        onCurve: true,
      })
    }
  }
  return result
}

const rotateTrueTypeToFirstOnCurve = (points: TrueTypeRawPoint[]) => {
  const firstOnCurveIndex = points.findIndex((point) => point.onCurve)
  if (firstOnCurveIndex <= 0) {
    return points
  }
  return [
    ...points.slice(firstOnCurveIndex),
    ...points.slice(0, firstOnCurveIndex),
  ]
}

// Rebuild a contour directly from raw TrueType points rather than opentype.js's
// flattened path commands, which emit a duplicated start point and zero-length
// segments (and a fabricated start for off-curve-first contours).
const trueTypeContourToPath = (
  rawPoints: TrueTypeRawPoint[],
  contourIndex: number
): PathData | null => {
  const points = rotateTrueTypeToFirstOnCurve(
    insertImpliedOnCurvePoints(rawPoints)
  )
  if (points.length === 0) {
    return null
  }

  const nodes: PathNode[] = []
  let nodeIndex = 0
  const idBase = contourIndex * 10000
  const isPrevOffCurve = (index: number) =>
    !points[(index - 1 + points.length) % points.length].onCurve

  points.forEach((point, index) => {
    if (!point.onCurve) {
      nodes.push(createNode(point.x, point.y, 'offcurve', idBase + nodeIndex))
    } else {
      // The on-curve node's segment type describes its incoming segment; the
      // first node's incoming segment wraps around from the tail.
      const segmentType: PathSegmentType = isPrevOffCurve(index)
        ? 'quadratic'
        : 'line'
      nodes.push(
        createOnCurveNode(point.x, point.y, segmentType, idBase + nodeIndex)
      )
    }
    nodeIndex += 1
  })

  if (nodes.length === 0) return null
  return { id: `p${contourIndex.toString(36)}`, nodes, closed: true }
}

const buildGlyphPathsFromCommands = (
  commands: opentype.PathCommand[]
): PathData[] => {
  const contours: opentype.PathCommand[][] = []
  let current: opentype.PathCommand[] = []
  for (const cmd of commands) {
    if (cmd.type === 'M' && current.length > 0) {
      contours.push(current)
      current = [cmd]
    } else {
      current.push(cmd)
    }
  }
  if (current.length > 0) contours.push(current)

  return contours
    .map((contour, contourIndex) => contourToPath(contour, contourIndex))
    .filter((path): path is PathData => Boolean(path))
}

const buildGlyphPaths = (
  glyph: opentype.Glyph,
  outlinesFormat: string | undefined
): PathData[] => {
  const rawPoints = (glyph as unknown as { points?: TrueTypeRawPoint[] }).points
  // TrueType outlines: reconstruct from raw points. Composite glyphs have no
  // own points, so fall back to the command path (already decomposed).
  if (outlinesFormat === 'truetype' && rawPoints && rawPoints.length > 0) {
    return splitTrueTypeContours(rawPoints)
      .map((contour, contourIndex) =>
        trueTypeContourToPath(contour, contourIndex)
      )
      .filter((path): path is PathData => Boolean(path))
  }
  return buildGlyphPathsFromCommands(glyph.path.commands)
}

const isRadical = (codePoint: number) =>
  codePoint >= 0x2e80 && codePoint <= 0x2fdf

// The first one is what the glyph is looked up by: the one in its name, or else
// the character rather than the radical of the same shape.
const listImportedUnicodes = (glyph: opentype.Glyph) => {
  const named = /^u(?:ni)?([0-9A-F]{4,6})$/.exec(glyph.name ?? '')?.[1]
  const rank = (codePoint: number) =>
    named && codePoint === Number.parseInt(named, 16)
      ? 0
      : isControlCodePoint(codePoint)
        ? 3
        : isRadical(codePoint)
          ? 2
          : 1
  return [...new Set(glyph.unicodes)]
    .sort((left, right) => rank(left) - rank(right) || left - right)
    .flatMap((codePoint) => toUnicodeString(codePoint) ?? [])
}

// Files do not always have the extension of their format.
const unpackFont = async (buffer: ArrayBuffer) => {
  const signature = String.fromCharCode(...new Uint8Array(buffer.slice(0, 4)))
  if (signature === 'wOF2') {
    const fonteditorCore = await ensureWoff2Ready()
    return toExactArrayBuffer(fonteditorCore.woff2tottf(buffer))
  }
  // opentype.js reads some files that the browser cannot unpack.
  return signature === 'wOFF' ? unpackWoff(buffer).catch(() => buffer) : buffer
}

export const importBinaryFontFile = async (file: File) => {
  const ext = file.name.split('.').pop()?.toLowerCase()
  const rawBuffer = await file.arrayBuffer()
  const buffer = await unpackFont(rawBuffer)
  const font = parseOpenType(buffer)
  const glyphs: Record<string, GlyphData> = {}
  const glyphOrder: string[] = []
  const glyphIds = listGlyphIds(font)
  const lineMetrics = buildLineMetricsFromOpenTypeFont(font)
  const getVerticalMetrics = readVerticalMetrics(
    buffer,
    lineMetrics,
    font.unitsPerEm
  )

  for (let idx = 0; idx < font.glyphs.length; idx += 1) {
    const glyph = font.glyphs.get(idx)
    const paths = buildGlyphPaths(glyph, font.outlinesFormat)

    const width = glyph.advanceWidth ?? font.unitsPerEm
    const metrics = buildGlyphMetrics(glyph, width)
    const verticalMetrics = getVerticalMetrics(idx, getInkTop(glyph))
    const glyphId = glyphIds[idx]
    glyphOrder.push(glyphId)
    glyphs[glyphId] = {
      id: glyphId,
      name: glyphId,
      // The cmap of many fonts maps unused code points to glyph 0.
      unicodes: idx === 0 ? [] : listImportedUnicodes(glyph),
      activeLayerId: 'public.default',
      layerOrder: ['public.default'],
      layers: {
        ['public.default']: {
          id: 'public.default',
          name: 'public.default',
          type: 'master',
          associatedMasterId: 'public.default',
          paths,
          componentRefs: [],
          anchors: [],
          guidelines: [],
          metrics,
          ...(verticalMetrics && { verticalMetrics }),
        },
      },
    }
  }

  const sourceFormat: ProjectSourceFormat =
    ext === 'ttf'
      ? 'ttf'
      : ext === 'otf'
        ? 'otf'
        : ext === 'woff2'
          ? 'woff2'
          : 'woff'

  const fontData = {
    glyphs,
    glyphOrder,
    fontInfo: buildFontInfoFromOpenTypeFont(font),
    unitsPerEm: font.unitsPerEm,
    lineMetricsHorizontalLayout: lineMetrics,
  } as FontData

  fontData.openTypeFeatures = extractBinaryFeatures(
    buffer,
    createFontFingerprint(fontData),
    glyphOrder
  )

  // Legacy `kern` table: convert to project kerning unless the font already
  // carries a GPOS kern feature (which shapers prefer, and which the IR or
  // preserved tables already cover — importing both would double the kerning).
  const hasGposKern =
    fontData.openTypeFeatures?.features.some(
      (feature) => feature.tag === 'kern'
    ) ||
    fontData.openTypeFeatures?.rawFeatureSnippets?.some(
      (snippet) => snippet.kind === 'feature' && snippet.tag === 'kern'
    )
  if (!hasGposKern) {
    const legacyPairs = parseLegacyKernPairs(
      (font as { kerningPairs?: Record<string, number> }).kerningPairs,
      glyphOrder
    )
    if (legacyPairs.length > 0) {
      fontData.kerningPairs = legacyPairs
    }
  }

  return {
    projectId: `font-${Date.now()}`,
    projectTitle: file.name.replace(/\.[^.]+$/, ''),
    fontData,
    sourceFormat,
    projectSourceData: buildBinarySourceData(sourceFormat),
  }
}

// Closed contours store their nodes rotated so a curve segment can wrap back to
// the start point: the first node is on-curve and its incoming segment's handles
// sit at the tail of the array (UFO canonical order). Rotating to the first
// on-curve node keeps moveTo on an on-curve point and lets the wrap-around
// segment below consume those trailing handles.
const rotateClosedContourToFirstOnCurve = (nodes: PathNode[]) => {
  const firstOnCurveIndex = nodes.findIndex((node) => isOnCurveNode(node))
  if (firstOnCurveIndex <= 0) {
    return nodes
  }
  return [
    ...nodes.slice(firstOnCurveIndex),
    ...nodes.slice(0, firstOnCurveIndex),
  ]
}

const appendShapeToPath = (path: opentype.Path, shape: PathData) => {
  if (shape.nodes.length === 0) return

  const { nodes: drawn } = addImpliedPoints(shape)
  const nodes = shape.closed ? rotateClosedContourToFirstOnCurve(drawn) : drawn
  const first = nodes[0]
  path.moveTo(first.x, first.y)

  const handles: PathNode[] = []
  const drawSegment = (target: PathNode) => {
    const segmentType = getNodeSegmentType(target)
    if (segmentType === 'cubic') {
      const [handle1, handle2] = handles
      if (handle1 && handle2) {
        path.curveTo(
          handle1.x,
          handle1.y,
          handle2.x,
          handle2.y,
          target.x,
          target.y
        )
      } else {
        path.lineTo(target.x, target.y)
      }
    } else if (segmentType === 'quadratic') {
      const [handle] = handles
      if (handle) {
        path.quadraticCurveTo(handle.x, handle.y, target.x, target.y)
      } else {
        path.lineTo(target.x, target.y)
      }
    } else {
      path.lineTo(target.x, target.y)
    }
    handles.length = 0
  }

  let i = 1
  while (i < nodes.length) {
    const node = nodes[i]
    if (isOffCurveNode(node)) {
      handles.push(node)
    } else if (isOnCurveNode(node)) {
      drawSegment(node)
    }
    i += 1
  }

  // Trailing off-curve handles form the segment that wraps back to the start
  // point; its segment type is recorded on the (rotated) first node.
  if (shape.closed && handles.length > 0) {
    drawSegment(first)
  }

  if (shape.closed) path.close()
}

export const getBinaryExportGlyphList = (fontData: FontData) => {
  const glyphIds = new Set<string>()
  const glyphList: GlyphData[] = []

  const appendGlyph = (glyphId: string) => {
    const glyph = fontData.glyphs[glyphId]
    if (!glyph || glyphIds.has(glyph.id)) {
      return
    }
    glyphIds.add(glyph.id)
    glyphList.push(glyph)
  }

  if (fontData.glyphs['.notdef']) {
    appendGlyph('.notdef')
  }

  for (const glyphId of fontData.glyphOrder ?? []) {
    appendGlyph(glyphId)
  }

  for (const glyphId of Object.keys(fontData.glyphs)) {
    appendGlyph(glyphId)
  }

  return glyphList
}

const isControlCodePoint = (codePoint: number) =>
  codePoint <= 0x1f || codePoint === 0x7f

export const exportFontAsBinary = (
  fontData: FontData,
  format: BinaryFontExportFormat
) =>
  exportGlyphListAsBinary({
    fontData,
    glyphs: getBinaryExportGlyphList(fontData),
    format,
  })

// Affine composition in DOMMatrix order: `outer` is applied after `inner`, so a
// point p maps to outer(inner(p)). Used to fold a component's transform into its
// parent's when flattening nested references.
const composeMatrices = (
  outer: ComponentMatrix,
  inner: ComponentMatrix
): ComponentMatrix => ({
  a: outer.a * inner.a + outer.c * inner.b,
  b: outer.b * inner.a + outer.d * inner.b,
  c: outer.a * inner.c + outer.c * inner.d,
  d: outer.b * inner.c + outer.d * inner.d,
  e: outer.a * inner.e + outer.c * inner.f + outer.e,
  f: outer.b * inner.e + outer.d * inner.f + outer.f,
})

const transformShape = (
  shape: PathData,
  matrix: ComponentMatrix
): PathData => ({
  ...shape,
  nodes: shape.nodes.map((node) => ({
    ...node,
    x: matrix.a * node.x + matrix.c * node.y + matrix.e,
    y: matrix.b * node.x + matrix.d * node.y + matrix.f,
  })),
})

// opentype.js glyphs only carry an outline path, so component references must be
// decomposed at export time: each referenced glyph's contours are pulled in with
// the component's affine transform applied. Recurses through nested components
// and guards against reference cycles.
const collectExportShapes = (
  glyph: GlyphData,
  glyphsById: Map<string, GlyphData>,
  matrix: ComponentMatrix,
  visiting: Set<string>
): PathData[] => {
  const layer = activeLayer(glyph)
  const isIdentity = isIdentityComponentMatrix(matrix)
  const shapes: PathData[] = layer.paths.map((shape) =>
    isIdentity ? shape : transformShape(shape, matrix)
  )
  for (const ref of layer.componentRefs) {
    const base = glyphsById.get(ref.glyphId)
    if (!base || visiting.has(ref.glyphId)) {
      continue
    }
    visiting.add(ref.glyphId)
    shapes.push(
      ...collectExportShapes(
        base,
        glyphsById,
        composeMatrices(matrix, getComponentMatrix(ref)),
        visiting
      )
    )
    visiting.delete(ref.glyphId)
  }
  return shapes
}

const IDENTITY_MATRIX: ComponentMatrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }

// The PostScript name (name ID 6 and the CFF Name INDEX) must be printable
// ASCII without spaces or PostScript delimiters. opentype.js derives it from
// the family name verbatim, so a CJK family name would put raw UTF-8 into the
// CFF Name INDEX — which fontTools then refuses to read back ("'ascii' codec
// can't decode byte …"). Other name records keep the original name; only the
// PostScript identity is sanitized.
export const toPostScriptFontName = (familyName: string, styleName: string) => {
  const clean = (value: string) =>
    value.replace(/[^\x21-\x7e]/g, '').replace(/[[\](){}<>/%]/g, '')
  const family = clean(familyName).replace(/\s/g, '')
  const style = clean(styleName).replace(/\s/g, '')
  const name = family
    ? `${family}${style ? `-${style}` : ''}`
    : style
      ? `KumikoExport-${style}`
      : ''
  return (name || 'KumikoExport').slice(0, 63)
}

// As a font file holds it: a single outline without components.
export const drawExportOutline = (
  glyph: GlyphData,
  glyphsById: Map<string, GlyphData>
) => {
  const path = new opentype.Path()
  collectExportShapes(
    glyph,
    glyphsById,
    IDENTITY_MATRIX,
    new Set([glyph.id])
  ).forEach((shape) => {
    appendShapeToPath(path, shape)
  })
  return path
}

export interface UnitedOutlines {
  // Only of glyphs that had overlaps, by glyph id.
  united: Map<string, PackedOutline>
  // Glyphs that keep their overlaps.
  overlappingIds: Set<string>
}

interface ExportGlyphListInput extends ExportStyle {
  postScriptStyleName?: string
  // Masters that will be merged need the same tables.
  isSetVertically?: boolean
  hasTrueTypeOutlines?: boolean
  outlines?: UnitedOutlines
  fontData: Pick<
    FontData,
    | 'fontInfo'
    | 'unitsPerEm'
    | 'lineMetricsHorizontalLayout'
    | 'openTypeFeatures'
    | 'kerningGroups'
    | 'kerningPairs'
    | 'verticalKerningPairs'
  >
  glyphs: GlyphData[]
}

const makeNotdefGlyph = (unitsPerEm: number) => {
  const width = Math.round(unitsPerEm / 2)
  const height = Math.round(unitsPerEm * 0.7)
  const stroke = Math.round(unitsPerEm / 20)
  const path = new opentype.Path()
  path.moveTo(0, 0)
  path.lineTo(width, 0)
  path.lineTo(width, height)
  path.lineTo(0, height)
  path.close()
  path.moveTo(stroke, stroke)
  path.lineTo(stroke, height - stroke)
  path.lineTo(width - stroke, height - stroke)
  path.lineTo(width - stroke, stroke)
  path.close()
  return new opentype.Glyph({ name: NOTDEF, advanceWidth: width, path })
}

// Every code point goes to one glyph, first of all to the one it is the main
// code point of. C0 controls (< U+0020) and U+007F stay out of the cmap, though
// the glyph may exist (SIL FDBP, fontbakery).
const listCodePoints = (glyph: GlyphData) =>
  getGlyphUnicodes(glyph)
    .map((unicode) => Number.parseInt(unicode, 16))
    .filter((codePoint) => !isControlCodePoint(codePoint))

const mapCodePoints = (glyphs: GlyphData[], names: string[]) => {
  const indexByName = new Map(names.map((name, index) => [name, index]))
  const glyphByCodePoint = new Map<number, number>()
  const codePoints = glyphs.map(listCodePoints)
  const assign = (codePoint: number, glyph: GlyphData) => {
    const index = indexByName.get(glyph.id)
    if (index && !glyphByCodePoint.has(codePoint)) {
      glyphByCodePoint.set(codePoint, index)
    }
  }
  glyphs.forEach((glyph, index) =>
    codePoints[index].slice(0, 1).forEach((item) => assign(item, glyph))
  )
  glyphs.forEach((glyph, index) =>
    codePoints[index].slice(1).forEach((item) => assign(item, glyph))
  )
  return glyphByCodePoint
}

const getInkRange = (glyph: opentype.Glyph) => {
  const bounds = glyph.getBoundingBox()
  return bounds.isEmpty()
    ? { yMin: 0, yMax: 0 }
    : { yMin: Math.round(bounds.y1), yMax: Math.round(bounds.y2) }
}

const buildVerticalTables = (
  { fontData, glyphs }: Pick<ExportGlyphListInput, 'fontData' | 'glyphs'>,
  names: string[],
  inkRanges: { yMin: number; yMax: number }[]
) => {
  const unitsPerEm = fontData.unitsPerEm ?? 1000
  const defaultOrigin = getDefaultVerticalOrigin(
    fontData.lineMetricsHorizontalLayout,
    unitsPerEm
  )
  const glyphsById = new Map(glyphs.map((glyph) => [glyph.id, glyph]))
  return makeVerticalTables(
    inkRanges.map(({ yMin, yMax }, index) => {
      const glyph = glyphsById.get(names[index])
      return {
        ...(glyph
          ? getVerticalPlace(glyph, defaultOrigin, unitsPerEm)
          : { advance: unitsPerEm, origin: defaultOrigin }),
        yMin,
        yMax,
      }
    }),
    defaultOrigin,
    unitsPerEm
  )
}

// The pre-feature sfnt exactly as the binary export builds it, exposed so the
// compile-runtime regression tests can feed fontTools the real thing.
export const buildExportSfntBuffer = (
  input: Omit<ExportGlyphListInput, 'format'>
): ArrayBuffer => {
  const hasNotdef = input.glyphs.some(
    ({ id }) => id === NOTDEF || id === UNNAMED_NOTDEF
  )
  const glyphCount = input.glyphs.length + (hasNotdef ? 0 : 1)
  if (glyphCount > MAX_FONT_GLYPHS) {
    throw new Error(
      `一個字型檔最多容納 ${MAX_FONT_GLYPHS.toLocaleString('en')} 個字符，這個專案有 ${glyphCount.toLocaleString('en')} 個。請先刪除用不到的字符再匯出。`
    )
  }
  const glyphsById = new Map(input.glyphs.map((glyph) => [glyph.id, glyph]))
  const glyphs = input.glyphs.map((glyph) => {
    const united = input.outlines?.united.get(glyph.id)
    const path = united
      ? new opentype.Path()
      : drawExportOutline(glyph, glyphsById)
    if (united) path.commands = unpackOutline(united)
    if (!input.hasTrueTypeOutlines) {
      path.commands = toCffCommands(path.commands)
    }
    return new opentype.Glyph({
      // Glyph identity must match the working name the FEA pipeline references;
      // production names reach the post table via UFO public.postscriptNames.
      name: glyph.id,
      // Only the OS/2 values come from this; the cmap is written below.
      unicode: listCodePoints(glyph)[0],
      advanceWidth: activeLayer(glyph).metrics.width,
      path,
    })
  })

  // Glyph 0 stands for characters the font lacks, so no other can be there.
  const indexOf = (id: string) => glyphs.findIndex(({ name }) => name === id)
  const notdefIndex =
    indexOf(NOTDEF) < 0 ? indexOf(UNNAMED_NOTDEF) : indexOf(NOTDEF)
  glyphs.unshift(
    notdefIndex < 0
      ? makeNotdefGlyph(input.fontData.unitsPerEm ?? 1000)
      : glyphs.splice(notdefIndex, 1)[0]
  )
  const names = glyphs.map(({ name }) => name ?? '')
  const isCidKeyed = needsCidKeys(glyphs.length)
  if (isCidKeyed) {
    // opentype.js leaves glyphs called .notdef out of the font's bounds.
    glyphs.slice(1).forEach((glyph) => {
      glyph.name = 'space'
    })
  }

  const familyName =
    input.familyName || input.fontData.fontInfo?.familyName || 'KumikoExport'
  const styleName = getExportStyleName(input.fontData.fontInfo, input)
  const postScriptStyle =
    input.postScriptStyleName ??
    getPostScriptStyleName(input.fontData.fontInfo, input)
  const postScriptName = toPostScriptFontName(familyName, postScriptStyle)
  // For the CFF table, which holds ASCII only. The name table is made below.
  const toAscii = (name: string, fallback: string) =>
    /^[\x20-\x7e]+$/.test(name) ? name : fallback
  const font = new opentype.Font({
    familyName: toAscii(familyName, toPostScriptFontName(familyName, '')),
    styleName: toAscii(styleName, toAscii(postScriptStyle, 'Regular')),
    postScriptName,
    unitsPerEm: input.fontData.unitsPerEm ?? 1000,
    ascender: 800,
    descender: -200,
    glyphs,
  })
  // The constructor refuses an ascender or descender of 0. A descender above 0
  // comes from fonts that leave out the minus sign.
  const { ascender, descender } =
    input.fontData.lineMetricsHorizontalLayout ?? {}
  font.ascender = ascender?.value ?? font.ascender
  font.descender = -Math.abs(descender?.value ?? font.descender)
  const outlines = input.hasTrueTypeOutlines
    ? glyphs.map((glyph) =>
        makeTrueTypeOutline(
          glyph,
          font.unitsPerEm,
          input.outlines?.overlappingIds.has(glyph.name ?? '')
        )
      )
    : null
  const plain = font.toArrayBuffer()
  const buffer = replaceFontTables(plain, {
    ...makeInfoTables(plain, { ...input, postScriptName }),
    cmap: makeCmapTable(mapCodePoints(input.glyphs, names)),
    ...((input.isSetVertically ?? isSetVertically(input.glyphs)) &&
      buildVerticalTables(input, names, outlines ?? glyphs.map(getInkRange))),
    // Only for CFF outlines.
    ...(outlines && { VORG: undefined }),
  })
  if (outlines) return toTrueTypeFont(buffer, outlines, names)
  return isCidKeyed ? toCidKeyedFont(buffer, names) : buffer
}

export const exportGlyphListAsBinary = (
  input: ExportGlyphListInput & { format: BinaryFontExportFormat }
) => {
  const hasTrueTypeOutlines = input.format === 'ttf'
  const sfntBuffer = buildExportSfntBuffer({ ...input, hasTrueTypeOutlines })
  const getOutputBuffer = async () => {
    const compiled = await compileManagedFontFeatures(
      sfntBuffer,
      input.fontData.openTypeFeatures,
      // Kerning rides along so kerning.plist data reaches the binary.
      {
        kerningGroups: input.fontData.kerningGroups,
        kerningPairs: input.fontData.kerningPairs,
        verticalKerningPairs: input.fontData.verticalKerningPairs,
        availableGlyphIds: new Set(input.glyphs.map((glyph) => glyph.id)),
      }
    )

    const compiledBuffer =
      hasTrueTypeOutlines || needsCidKeys(input.glyphs.length + 1)
        ? withoutGlyphNames(compiled)
        : compiled

    if (input.format === 'woff') {
      const fonteditorCore = await loadFontEditorCore()
      const woff = fonteditorCore.ttf2woff(compiledBuffer)
      // It says TrueType for every font.
      new Uint8Array(woff).set(new Uint8Array(compiledBuffer, 0, 4), 4)
      return woff
    }
    if (input.format === 'woff2') {
      const fonteditorCore = await ensureWoff2Ready()
      return toExactArrayBuffer(fonteditorCore.ttftowoff2(compiledBuffer))
    }
    return compiledBuffer
  }
  const mime =
    input.format === 'woff2'
      ? 'font/woff2'
      : input.format === 'woff'
        ? 'font/woff'
        : input.format === 'otf'
          ? 'font/otf'
          : 'font/ttf'
  return getOutputBuffer().then((buffer) => new Blob([buffer], { type: mime }))
}
