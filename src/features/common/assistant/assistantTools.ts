import {
  getGlyphLayer,
  type FontData,
  type GlyphData,
  type PathData,
} from '@/domain'
import {
  asText,
  findCharacter,
  findGlyph,
  getLookup,
  getProject,
  loadGlyphs,
  type Arguments,
  type AssistantResult,
} from '@/features/common/assistant/assistantProject'
import { canAssistantWrite } from '@/features/common/assistant/assistantPermission'
import { flattenLayer } from '@/features/common/assistant/draftContext'
import { editDraft } from '@/features/common/assistant/draftEdits'
import {
  describeStrokes,
  draftGlyphs,
  saveGlyphs,
} from '@/features/common/assistant/glyphDrafts'
import {
  drawGlyphSheet,
  markPieces,
} from '@/features/common/assistant/drawGlyphSheet'
import { requestQualityAnalysis } from '@/features/common/qualityCheck/hooks/useQualityAnalysis'
import { loadQualityDismissals } from '@/features/common/qualityCheck/hooks/useQualityDismissals'
import { computeCharsetCoverage } from '@/lib/charsetCoverage'
import {
  getFontVerticalBox,
  getPathsBounds,
  mapGlyphwikiBoxToFontUnits,
} from '@/lib/components/componentAssembly'
import {
  defaultGlyphPackageGroupIds,
  loadDefaultGlyphPackages,
} from '@/lib/glyph/defaultGlyphPackages'
import {
  isEmptyGlyphToEdit,
  isKnownBlankGlyph,
} from '@/lib/glyph/glyphBlankness'
import {
  buildGlyphPreviewData,
  buildPathSvg,
} from '@/lib/glyph/glyphPreviewData'
import { getGlyphUnicodeChar } from '@/lib/glyph/glyphUnicode'
import {
  isOpenComment,
  listCommentsByAge,
  MAX_COMMENT_LENGTH,
} from '@/lib/glyph/glyphComments'
import { needsReview } from '@/lib/glyph/glyphReview'
import { getGlyphNameInfoMap } from '@/lib/glyph/glyphNameInfo'
import { listPieces } from '@/lib/components/outlinePieces'
import { cutPartFromCharacter } from '@/lib/components/partReplacement'
import { getGlyphwikiComposition } from '@/lib/glyph/glyphwikiComposition'
import { unicodeHexToCharacter } from '@/lib/project/unicode'
import { isHanGlyph } from '@/lib/qualityCheck/hanClassification'
import { withoutDismissed } from '@/lib/qualityCheck/qualityDismissals'
import {
  RADAR_SUSPECT_SCORE,
  type RadarGlyphEvaluation,
} from '@/lib/qualityCheck/qualityRadar'
import { buildRadarAdvice } from '@/lib/qualityCheck/radarAdvice'

const MAX_TEXT_LENGTH = 5000

const requireGlyph = (fontData: FontData, name: unknown) => {
  const glyph = findGlyph(fontData, String(name))
  if (!glyph) {
    throw new Error(`The font has no glyph for "${String(name)}".`)
  }
  return glyph
}

const nameGlyph = (glyph: GlyphData) => ({
  glyph: glyph.id,
  character: getGlyphUnicodeChar(glyph) ?? undefined,
})

const getList = (value: unknown) => (Array.isArray(value) ? value : [value])

// Glyphs that the font lacks must not hide the answer about the others.
const findGlyphs = (fontData: FontData, value: unknown, maximum: number) => {
  const names = getList(value).slice(0, maximum).map(String)
  const glyphs = names.flatMap((name) => findGlyph(fontData, name) ?? [])
  if (glyphs.length === 0) {
    throw new Error(`The font has none of these glyphs: ${names.join(' ')}`)
  }
  const missing = names.filter((name) => !findGlyph(fontData, name))
  return {
    glyphs: [...new Set(glyphs)],
    notes:
      missing.length > 0
        ? [asText(`Not in the font: ${missing.join(' ')}`)]
        : [],
  }
}

const getCount = (value: unknown, fallback: number, maximum: number) =>
  Number.isInteger(value)
    ? Math.min(Math.max(value as number, 0), maximum)
    : fallback

const describeProject = () => {
  const {
    fontData,
    projectTitle,
    activeMasterId,
    workspaceView,
    editorGlyphIds,
    editorActiveGlyphIndex,
    selectedGlyphId,
  } = getProject()
  const glyphs = Object.values(fontData.glyphs)
  const viewed =
    fontData.glyphs[
      editorGlyphIds[editorActiveGlyphIndex] ?? selectedGlyphId ?? ''
    ]
  return asText({
    title: projectTitle,
    family: fontData.fontInfo?.familyName,
    unitsPerEm: fontData.unitsPerEm ?? 1000,
    emBox: getFontVerticalBox(fontData),
    lineMetrics: Object.fromEntries(
      Object.entries(fontData.lineMetricsHorizontalLayout ?? {}).map(
        ([name, { value }]) => [name, value]
      )
    ),
    glyphCount: glyphs.length,
    emptyGlyphCount: glyphs.filter(isEmptyGlyphToEdit).length,
    axes: fontData.axes?.axes.map(
      ({ name, tag, minValue, defaultValue, maxValue, values }) => ({
        name,
        tag,
        minValue,
        defaultValue,
        maxValue,
        values,
      })
    ),
    masters: Object.values(fontData.sources ?? {}).map(
      ({ id, name, location }) => ({ id, name, location })
    ),
    activeMaster: activeMasterId ?? undefined,
    mayAddGlyphs: canAssistantWrite(),
    screen: workspaceView,
    viewedGlyph: viewed && nameGlyph(viewed),
  })
}

const checkCharacters = ({ text }: Arguments) => {
  const { fontData } = getProject()
  const result = { drawn: '', empty: '', missing: '' }
  for (const character of new Set(String(text).slice(0, MAX_TEXT_LENGTH))) {
    if (/\s/.test(character)) continue
    const glyph = findCharacter(fontData, character)
    result[
      !glyph ? 'missing' : isEmptyGlyphToEdit(glyph) ? 'empty' : 'drawn'
    ] += character
  }
  return asText(result)
}

const listMissingCharacters = async ({ charset, offset, limit }: Arguments) => {
  const { fontData } = getProject()
  const lookup = getLookup(fontData)
  const [packageGroups, nameInfo] = await Promise.all([
    Promise.all(defaultGlyphPackageGroupIds.map(loadDefaultGlyphPackages)),
    getGlyphNameInfoMap(),
  ])
  const packages = packageGroups.flat()
  if (charset === undefined) {
    return asText(
      packages.map((glyphPackage) => {
        const coverage = computeCharsetCoverage(glyphPackage, lookup, nameInfo)
        return {
          charset: glyphPackage.id,
          label: `${glyphPackage.section} ${glyphPackage.label}`,
          total: coverage.total,
          drawn: coverage.drawnCount,
          empty: coverage.emptyGlyphNames.length,
          missing: coverage.missingGlyphNames.length,
        }
      })
    )
  }
  const glyphPackage = packages.find(({ id }) => id === charset)
  if (!glyphPackage) {
    throw new Error(
      `Unknown charset. Known: ${packages.map(({ id }) => id).join(', ')}`
    )
  }
  const { emptyGlyphNames, missingGlyphNames } = computeCharsetCoverage(
    glyphPackage,
    lookup,
    nameInfo
  )
  const names = [...missingGlyphNames, ...emptyGlyphNames]
  const start = getCount(offset, 0, names.length)
  const page = names.slice(start, start + getCount(limit, 300, 1000))
  const result = { characters: '', otherGlyphs: [] as string[] }
  for (const name of page) {
    const character = unicodeHexToCharacter(
      /^u(?:ni)?([0-9A-F]{4,6})$/i.exec(name)?.[1] ??
        nameInfo.get(name)?.unicode ??
        null
    )
    if (character) {
      result.characters += character
    } else {
      result.otherGlyphs.push(name)
    }
  }
  return asText({
    charset,
    total: names.length,
    offset: start,
    ...result,
    next: start + page.length < names.length ? start + page.length : undefined,
  })
}

// Measured where the outlines of the parts can be told apart.
const listParts = async (
  fontData: FontData,
  character: string | null,
  paths: PathData[] = [],
  width = 0
) => {
  // The outlines are worth reading even if this extra data does not load.
  const parts = character
    ? await getGlyphwikiComposition(character).catch(() => null)
    : null
  const frame = {
    advanceWidth: width || (fontData.unitsPerEm ?? 1000),
    verticalBox: getFontVerticalBox(fontData),
  }
  return parts?.map(({ char, box }, index) => {
    const siblings = parts
      .filter((_, other) => other !== index)
      .map((other) => other.box)
    const cut = cutPartFromCharacter(
      paths,
      { form: char, box, siblings },
      frame
    )
    const measured = cut && getPathsBounds(cut)
    const rect =
      measured ??
      mapGlyphwikiBoxToFontUnits(box, frame.advanceWidth, frame.verticalBox)
    return {
      part: char,
      box: Object.fromEntries(
        Object.entries(rect).map(([side, value]) => [side, Math.round(value)])
      ),
      strokes: cut ? describeStrokes(cut) : undefined,
      isGuess: measured ? undefined : true,
    }
  })
}

const MAX_COMMENTS = 50

const describeOpenComments = (glyph: GlyphData) => {
  const open = listCommentsByAge(glyph).filter(isOpenComment)
  const textOf = ({ text }: { text: string }) =>
    text.slice(0, MAX_COMMENT_LENGTH)
  return open.length > 0
    ? open.slice(-MAX_COMMENTS).map((comment) => ({
        x: comment.x,
        y: comment.y,
        layer: comment.masterId,
        text: textOf(comment),
        replies: comment.replies?.slice(-MAX_COMMENTS).map(textOf),
      }))
    : undefined
}

const describeGlyph = async ({ glyph: name, layer: layerId }: Arguments) => {
  const { fontData, activeMasterId } = getProject()
  const character = String(name)
  if (!findGlyph(fontData, character)) {
    const parts = await listParts(fontData, character)
    return asText({
      character,
      status: 'missing',
      parts: parts ?? undefined,
    })
  }
  const { id } = requireGlyph(fontData, name)
  const glyph = (await loadGlyphs([id]))[id]
  if (layerId !== undefined && !glyph?.layers?.[String(layerId)]) {
    throw new Error(
      `Unknown layer. Known: ${Object.keys(glyph?.layers ?? {}).join(', ')}`
    )
  }
  const layer = getGlyphLayer(
    glyph,
    layerId === undefined ? activeMasterId : String(layerId)
  )
  if (!glyph || !layer) {
    throw new Error('The outlines of this glyph could not be read.')
  }
  return asText({
    ...nameGlyph(glyph),
    status:
      layer.paths.length > 0 ||
      layer.componentRefs.length > 0 ||
      isKnownBlankGlyph(glyph)
        ? 'drawn'
        : 'empty',
    needsReview: needsReview(glyph) || undefined,
    note: glyph.note ?? undefined,
    openComments: describeOpenComments(glyph),
    layers: Object.values(glyph.layers ?? {}).map(({ id, name, type }) => ({
      id,
      name,
      type: type ?? 'master',
    })),
    layer: layer.id,
    width: layer.metrics.width,
    bounds: getPathsBounds(layer.paths) ?? undefined,
    contours: layer.paths.map((path) => ({
      id: path.id,
      d: buildPathSvg({ paths: [path] }),
    })),
    components: layer.componentRefs.map(
      ({ glyphId, x, y, scaleX, scaleY, rotation }) => ({
        glyph: glyphId,
        x,
        y,
        scaleX,
        scaleY,
        rotation,
      })
    ),
    anchors: layer.anchors.map(({ name, x, y }) => ({ name, x, y })),
    parts: await listParts(
      fontData,
      getGlyphUnicodeChar(glyph),
      // Components are not in the outlines, so their parts cannot be measured.
      layer.componentRefs.length > 0 ? [] : layer.paths,
      layer.metrics.width
    ),
  })
}

const viewGlyphs = async ({ glyphs: names, guides, pieces }: Arguments) => {
  const project = getProject()
  const { fontData, activeMasterId } = project
  const { glyphs: found, notes } = findGlyphs(fontData, names, 24)
  const ids = found.map(({ id }) => id)
  const glyphs = await loadGlyphs(ids)
  const sheet = ids.map((id) => {
    const glyph = glyphs[id] ?? fontData.glyphs[id]!
    return {
      label: getGlyphUnicodeChar(glyph) ?? id,
      width: getGlyphLayer(glyph, activeMasterId)?.metrics.width ?? 0,
      shapes: buildGlyphPreviewData(
        glyph,
        glyphs,
        fontData.unitsPerEm,
        activeMasterId,
        { useCache: false }
      ).shapes,
      ...(pieces === true
        ? {
            isPale: true,
            marks: markPieces(
              listPieces(flattenLayer(project, glyphs, id) ?? [])
            ),
          }
        : {}),
    }
  })
  return [
    {
      type: 'image' as const,
      mimeType: 'image/png',
      data: await drawGlyphSheet(sheet, {
        ...getFontVerticalBox(fontData),
        guides: guides !== false,
      }),
    },
    ...notes,
  ]
}

const describeEvaluation = ({
  glyphId,
  character,
  score,
  reasons,
}: RadarGlyphEvaluation) => ({
  glyph: glyphId,
  character,
  score: Math.round(score * 10) / 10,
  suspicious: score >= RADAR_SUSPECT_SCORE,
  advice: reasons.map((reason) => {
    const { severity, title, detail, action } = buildRadarAdvice(reason)
    return {
      severity,
      title,
      detail,
      action: action ?? undefined,
      part: reason.part,
      typicalGlyphs: reason.peerCharacters?.join(''),
    }
  }),
})

const checkQuality = async ({ glyphs: names, limit }: Arguments) => {
  const {
    fontData,
    projectId,
    referenceFontResidualEnabled,
    referenceFontResidualStatus,
    referenceFontResidualData,
  } = getProject()
  const request = names === undefined ? null : findGlyphs(fontData, names, 50)
  const [{ radar }, dismissals] = await Promise.all([
    requestQualityAnalysis(
      fontData,
      referenceFontResidualEnabled && referenceFontResidualStatus === 'ready'
        ? (referenceFontResidualData ?? undefined)
        : undefined
    ),
    loadQualityDismissals(projectId),
  ])
  if (!radar) {
    return asText('The font has too few Chinese glyphs to compare.')
  }
  const review = (evaluation: RadarGlyphEvaluation) =>
    withoutDismissed(evaluation, dismissals?.[evaluation.glyphId])
  if (!request) {
    const suspects = radar.suspects
      .map(review)
      .filter(({ score }) => score >= RADAR_SUSPECT_SCORE)
      .sort((left, right) => right.score - left.score)
    return asText({
      comparedGlyphs: radar.sampleCount,
      suspiciousGlyphs: suspects.length,
      glyphs: suspects
        .slice(0, getCount(limit, 20, 100))
        .map(describeEvaluation),
    })
  }
  const answers = asText(
    request.glyphs.map((glyph) => {
      const evaluation = radar.evaluationByGlyphId.get(glyph.id)
      return evaluation
        ? describeEvaluation(review(evaluation))
        : {
            ...nameGlyph(glyph),
            notCompared: isEmptyGlyphToEdit(glyph)
              ? 'The glyph is empty.'
              : isHanGlyph(glyph)
                ? 'Too few similar glyphs, or not a full character.'
                : 'Only Chinese characters are compared.',
          }
    })
  )
  return [answers, ...request.notes]
}

type Content = AssistantResult['content'][number]

export const assistantTools: Record<
  string,
  (args: Arguments) => Content | Content[] | Promise<Content | Content[]>
> = {
  get_project: describeProject,
  check_characters: checkCharacters,
  list_missing_characters: listMissingCharacters,
  get_glyph: describeGlyph,
  view_glyphs: viewGlyphs,
  check_quality: checkQuality,
  draft_glyphs: draftGlyphs,
  edit_draft: editDraft,
  save_glyphs: saveGlyphs,
}

export const runAssistantTool = async (
  name: string,
  args: Arguments
): Promise<AssistantResult> => {
  try {
    const tool = Object.hasOwn(assistantTools, name)
      ? assistantTools[name]
      : undefined
    if (!tool) {
      throw new Error(`This version of Kumiko has no tool "${name}".`)
    }
    return { content: [await tool(args)].flat() }
  } catch (error) {
    return {
      content: [asText(error instanceof Error ? error.message : String(error))],
      isError: true,
    }
  }
}
