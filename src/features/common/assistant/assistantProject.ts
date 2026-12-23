import type { FontData, GlyphData } from '@/domain'
import {
  getGlyphComponentGlyphIds,
  isGlyphGeometryLoaded,
} from '@/domain/glyphGeometryState'
import {
  buildGlyphLookupMap,
  findGlyphByPackageName,
} from '@/lib/charsetCoverage'
import { hasDrawableGlyphContent } from '@/lib/glyph/glyphBlankness'
import { getGlyphUnicodes } from '@/lib/glyph/glyphUnicode'
import { isProjectBeingReplaced } from '@/lib/project/flushPendingDraft'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import { unicodeHexToCharacter } from '@/lib/project/unicode'
import { useStore } from '@/store'

export type Arguments = Record<string, unknown>

export interface AssistantResult {
  content: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; data: string; mimeType: string }
  >
  isError?: boolean
}

export const asText = (value: unknown): AssistantResult['content'][number] => ({
  type: 'text',
  text: typeof value === 'string' ? value : JSON.stringify(value),
})

export const getProject = () => {
  const state = useStore.getState()
  const { fontData, projectId } = state
  if (!fontData || !projectId) {
    throw new Error(
      'No font project is open in Kumiko. Ask the user to open one.'
    )
  }
  return { ...state, fontData, projectId }
}

// For after a wait: what was read before belongs to that version of the font.
export const requireSameProject = ({
  projectId,
  projectLoadCount,
}: ReturnType<typeof getProject>) => {
  if (isProjectBeingReplaced(projectId)) {
    throw new Error(
      'Kumiko is loading another version of this font. Wait a moment, then look at the glyphs again.'
    )
  }
  const now = useStore.getState()
  if (
    now.projectId !== projectId ||
    now.projectLoadCount !== projectLoadCount
  ) {
    throw new Error(
      'The user closed, switched or updated the font in the meantime. Call get_project, then start again.'
    )
  }
}

const lookups = new WeakMap<FontData['glyphs'], Map<string, GlyphData>>()
export const getLookup = ({ glyphs }: FontData) => {
  const known = lookups.get(glyphs) ?? buildGlyphLookupMap(glyphs)
  lookups.set(glyphs, known)
  return known
}

const characterMaps = new WeakMap<FontData['glyphs'], Map<string, GlyphData>>()
export const findCharacter = ({ glyphs }: FontData, character: string) => {
  let characters = characterMaps.get(glyphs)
  if (!characters) {
    characters = new Map()
    for (const glyph of Object.values(glyphs)) {
      for (const unicode of getGlyphUnicodes(glyph)) {
        const encoded = unicodeHexToCharacter(unicode)
        const known = encoded && characters.get(encoded)
        if (
          encoded &&
          (!known ||
            (!hasDrawableGlyphContent(known) && hasDrawableGlyphContent(glyph)))
        ) {
          characters.set(encoded, glyph)
        }
      }
    }
    characterMaps.set(glyphs, characters)
  }
  return characters.get(character)
}

export const findGlyph = (fontData: FontData, name: string) =>
  ([...name].length === 1 ? findCharacter(fontData, name) : undefined) ??
  fontData.glyphs[name] ??
  findGlyphByPackageName(getLookup(fontData), name)

// With outlines, also of components, whether or not they are in memory. What
// is in memory may be newer than what is saved.
export const loadGlyphs = async (glyphIds: string[]) => {
  const project = getProject()
  const { fontData, projectId } = project
  const glyphs: Record<string, GlyphData> = {}
  const unloadedIds = new Set<string>()
  const visit = (id: string) => {
    const glyph = fontData.glyphs[id]
    if (!glyph || glyphs[id] || unloadedIds.has(id)) return
    if (isGlyphGeometryLoaded(glyph)) {
      glyphs[id] = glyph
    } else {
      unloadedIds.add(id)
    }
    // The list of a glyph in memory is as old as its last save.
    getGlyphComponentGlyphIds(
      isGlyphGeometryLoaded(glyph)
        ? { ...glyph, componentGlyphIds: undefined }
        : glyph
    ).forEach(visit)
  }
  glyphIds.forEach(visit)
  if (unloadedIds.size > 0) {
    const saved = await loadProjectGlyphGeometryClosure(
      projectId,
      [...unloadedIds],
      { loadedGlyphIds: Object.keys(glyphs) }
    )
    requireSameProject(project)
    for (const glyph of saved) {
      glyphs[glyph.id] = glyph
    }
  }
  return glyphs
}
