import { useEffect, useMemo, useState } from 'react'
import {
  activeLayer,
  type FontData,
  type GlyphData,
  type PathData,
} from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { isInterpolatedGlyphLocation } from '@/font/designspaceLocation'
import {
  canShareLayer,
  cutPartFromCharacter,
  cutPartFromDonor,
  findReplaceablePart,
  keepConsistentCuts,
  listReplacedPaths,
  placePart,
  rankPartDonors,
  type PartDonor,
} from '@/lib/components/partReplacement'
import {
  findInnerSlots,
  findPartSlots,
  getRadicalForms,
  isSameBox,
  type PartSlot,
} from '@/lib/components/radicalForms'
import { unionBoxes } from '@/lib/glyph/glyphwikiComposition'
import { getGlyphCharacter } from '@/lib/glyph/glyphRelations'
import { keyOfBox } from '@/lib/components/missingParts'
import { mayMissShapes } from '@/lib/glyph/undrawnShapes'
import { canonicalizeComponent } from '@/lib/glyph/glyphwikiVariants'
import {
  usePartDatasets,
  type PartDatasets,
} from '@/features/editor/leftPanel/hooks/usePartDatasets'
import { useFittedPart } from '@/features/editor/leftPanel/hooks/useFittedPart'
import {
  donorLayerOf,
  frameOf,
  loadGlyphs,
  selectPaths,
  type PartSource,
} from '@/features/editor/leftPanel/utils/partGlyphs'
import {
  getPlacedParts,
  rememberPlacedPart,
} from '@/features/editor/leftPanel/utils/placedParts'
import { useStore } from '@/store'

const MAX_SOURCES = 8
const MAX_TRIED_SOURCES = 24

const EMPTY_PATHS: PathData[] = []
const NONE: string[] = []
const NO_SOURCES: PartSource[] = []

interface PartMatcher {
  forms: string[]
  toForm: (value: string) => string | null
}

export interface PartBatchSource {
  character: string
  layerId: string
  advanceWidth: number
  slot: PartSlot
  paths: PathData[]
  targets: PartDonor[]
}

interface SourceSearch {
  projectId: string
  fontData: FontData
  form: string
  donors: PartDonor[]
  target: PartSlot
  layerId: string
  advanceWidth: number
}

const findSources = async (
  input: SourceSearch,
  cut: typeof cutPartFromDonor = cutPartFromDonor
) => {
  const { fontData, target } = input
  const donors = input.donors.slice(0, MAX_TRIED_SOURCES)
  const standaloneId = Object.values(fontData.glyphs).find(
    (glyph) => getGlyphCharacter(glyph) === input.form
  )?.id
  const [standalone, ...glyphs] = await loadGlyphs(input.projectId, [
    standaloneId ?? '',
    ...donors.map((donor) => donor.glyphId),
  ])
  const cuts = donors.flatMap((donor, index): PartSource[] => {
    const glyph = glyphs[index]
    const layer = donorLayerOf(glyph, input.layerId, fontData)
    if (
      !glyph ||
      !layer ||
      layer.componentRefs.length > 0 ||
      mayMissShapes(layer)
    ) {
      return []
    }
    const frame = frameOf(fontData, layer.metrics.width)
    const isWhole = donor.slot.siblings.length === 0
    const part = isWhole ? layer.paths : cut(layer.paths, donor.slot, frame)
    return part
      ? [
          {
            glyphId: donor.glyphId,
            cut: part,
            whole: layer.paths,
            slot: donor.slot,
            advanceWidth: frame.advanceWidth,
            glyph,
            paths: placePart(
              part,
              { slot: donor.slot, frame },
              { slot: target, frame: frameOf(fontData, input.advanceWidth) }
            ),
          },
        ]
      : []
  })
  return keepConsistentCuts(
    cuts,
    donorLayerOf(standalone, input.layerId, fontData)?.paths.length ?? null
  )
}

const makeMatcher = (
  { variantMap }: PartDatasets,
  component: string
): PartMatcher => {
  const canon = (value: string) => canonicalizeComponent(variantMap, value)
  const forms = getRadicalForms(canon(component))
  return {
    forms,
    toForm: (value) => {
      const form = canon(value)
      return forms.includes(form) ? form : null
    },
  }
}

const listDonors = (
  { compositionMap }: PartDatasets,
  { toForm }: PartMatcher,
  glyphId: string | null,
  slot: PartSlot,
  isAnySize = false
) =>
  rankPartDonors(
    // Read once per search: outlines change on every edit, characters do not.
    Object.values(useStore.getState().fontData?.glyphs ?? {}).flatMap(
      (glyph) => {
        const donor = glyph.id === glyphId ? null : getGlyphCharacter(glyph)
        if (!donor) return []
        const form = isAnySize && toForm(donor)
        const slots = form
          ? [{ form, box: boxOfWhole(compositionMap, donor), siblings: [] }]
          : findPartSlots(compositionMap, donor, toForm)
        return slots.length > 0 ? [{ glyphId: glyph.id, slots }] : []
      }
    ),
    slot,
    isAnySize ? Number.POSITIVE_INFINITY : undefined
  )

const boxOfWhole = (
  compositionMap: PartDatasets['compositionMap'],
  character: string
) =>
  unionBoxes(
    (
      compositionMap.get(character) ?? [
        { box: { x1: 0, y1: 0, x2: 200, y2: 200 } },
      ]
    ).map(({ box }) => box)
  )

// For when nothing better was found: cut with the boxes fitted to the font,
// and after that of another size than the place.
const findOtherSources = async (
  datasets: PartDatasets,
  glyphId: string | null,
  input: SourceSearch
) => {
  const sources = await findSources(input, cutPartFromCharacter)
  if (sources.length > 0) return { sources, smaller: NONE }
  const matcher = makeMatcher(datasets, input.form)
  const donors = listDonors(datasets, matcher, glyphId, input.target, true)
  return {
    sources: await findSources(
      { ...input, donors: donors.get(input.form) ?? [] },
      cutPartFromCharacter
    ),
    smaller: await findSmaller(datasets, glyphId, input),
    isFar: true,
  }
}

// The parts of a part that can be taken where the whole one cannot.
const findSmaller = async (
  datasets: PartDatasets,
  glyphId: string | null,
  input: Omit<SourceSearch, 'form' | 'donors'>
) => {
  const smaller: string[] = []
  for (const target of findInnerSlots(datasets.compositionMap, input.target)) {
    const matcher = makeMatcher(datasets, target.form)
    const form = matcher.toForm(target.form)
    const donors =
      form && listDonors(datasets, matcher, glyphId, target).get(form)
    if (
      donors &&
      (await findSources({ ...input, form, donors, target })).length > 0
    ) {
      smaller.push(target.form)
    }
  }
  return smaller
}

export function usePartForms(
  selectedGlyph: GlyphData | null,
  component: string | null,
  missing: readonly PartSlot[] = []
) {
  const datasets = usePartDatasets()
  const projectId = useStore((state) => state.projectId)
  const glyphCount = useStore((state) =>
    state.fontData?.glyphOrder
      ? state.fontData.glyphOrder.length
      : Object.keys(state.fontData?.glyphs ?? {}).length
  )
  const isEditable = useStore(
    (state) =>
      !state.isDesignspaceScrubbing &&
      !isInterpolatedGlyphLocation(
        state.fontData,
        selectedGlyph,
        state.editLocation
      )
  )
  const unitsPerEm = useStore((state) => state.fontData?.unitsPerEm)
  const lineMetricsHorizontalLayout = useStore(
    (state) => state.fontData?.lineMetricsHorizontalLayout
  )
  const replacePaths = useStore((state) => state.replacePaths)
  const putPart = useStore((state) => state.putPart)
  const setPreview = useStore((state) => state.setPartReplacementPreview)
  const [choice, setChoice] = useState<{
    // Null for the first one that is not drawn.
    slotIndex: number | null
    form: string | null
    // Null for the best one where nothing is drawn yet, and empty for none.
    sourceId: string | null
  }>({ slotIndex: null, form: null, sourceId: null })

  const glyphId = selectedGlyph?.id ?? null
  const character = getGlyphCharacter(selectedGlyph)
  const layer =
    selectedGlyph && isGlyphGeometryLoaded(selectedGlyph)
      ? activeLayer(selectedGlyph)
      : null
  const layerId = layer?.id ?? null
  const advanceWidth = layer?.metrics.width ?? 0
  const layerPaths = layer?.paths ?? EMPTY_PATHS

  const matcher = useMemo(
    () => (datasets && component ? makeMatcher(datasets, component) : null),
    [component, datasets]
  )

  const slots = useMemo(
    () =>
      datasets && matcher && character
        ? findPartSlots(datasets.compositionMap, character, matcher.toForm)
        : [],
    [character, datasets, matcher]
  )
  const slotIndex =
    choice.slotIndex ??
    Math.max(
      0,
      slots.findIndex(({ box }) =>
        missing.some((other) => isSameBox(other.box, box))
      )
    )
  const slot = slots[slotIndex] ?? null

  const donorsByForm = useMemo(() => {
    if (!datasets || !matcher || !slot || glyphCount === 0) {
      return new Map<string, PartDonor[]>()
    }
    return listDonors(datasets, matcher, glyphId, slot)
  }, [datasets, glyphCount, glyphId, matcher, slot])

  const form = choice.form ?? slot?.form ?? null
  const search = useMemo(() => {
    // Without any donor there can still be some for its smaller parts.
    const donors = (form && donorsByForm.get(form)) || []
    return form && slot && layerId
      ? { form, donors, target: slot, layerId, advanceWidth }
      : null
  }, [advanceWidth, donorsByForm, form, layerId, slot])

  const [found, setFound] = useState<{
    search: typeof search
    sources: PartSource[]
    smaller: string[]
    isFar?: boolean
  } | null>(null)
  useEffect(() => {
    const fontData = useStore.getState().fontData
    if (!projectId || !fontData || !search || !datasets) {
      return
    }
    let cancelled = false
    const input = { projectId, fontData, ...search }
    void findSources(input)
      .then(async (sources) =>
        sources.length > 0
          ? { sources, smaller: NONE }
          : findOtherSources(datasets, glyphId, input)
      )
      .catch(() => ({ sources: [], smaller: NONE }))
      .then((result) => {
        if (!cancelled) {
          setFound({ search, ...result })
        }
      })
    return () => {
      cancelled = true
    }
  }, [datasets, glyphId, projectId, search])

  const hasComponentRefs = Boolean(layer?.componentRefs.length)
  const isAllShown = useMemo(
    () => Boolean(layer && !mayMissShapes(layer)),
    [layer]
  )
  const swapped = useMemo(() => {
    const part =
      slot &&
      getPlacedParts(projectId, glyphId, layerId).get(keyOfBox(slot.box))
    const paths = layerPaths.filter((path) => part?.pathIds.includes(path.id))
    return part && paths.length === part.pathIds.length
      ? { form: part.form, paths }
      : null
  }, [glyphId, layerId, layerPaths, projectId, slot])
  const replaceable = useMemo(() => {
    if (!slot || hasComponentRefs) {
      return null
    }
    if (swapped) return swapped.paths
    // What was put in beside it may reach into this place.
    const placed = getPlacedParts(projectId, glyphId, layerId)
    const beside = new Set(
      slot.siblings.flatMap((box) => placed.get(keyOfBox(box))?.pathIds ?? [])
    )
    return findReplaceablePart(
      layerPaths.filter(({ id }) => !beside.has(id)),
      slot,
      frameOf({ unitsPerEm, lineMetricsHorizontalLayout }, advanceWidth)
    )
  }, [
    advanceWidth,
    glyphId,
    hasComponentRefs,
    layerId,
    layerPaths,
    lineMetricsHorizontalLayout,
    projectId,
    slot,
    swapped,
    unitsPerEm,
  ])
  const isSearching = search !== null && found?.search !== search
  const isFar = Boolean(found?.isFar)
  const foundSources =
    found &&
    !isSearching &&
    // What is drawn has the size that the place needs.
    !(isFar && replaceable && replaceable.length > 0)
      ? found.sources
      : NO_SOURCES
  const removed = useMemo(() => {
    const [source] = foundSources
    if (!replaceable) return EMPTY_PATHS
    return swapped || !source
      ? replaceable
      : listReplacedPaths(replaceable, source.paths)
  }, [foundSources, replaceable, swapped])
  const kept = useMemo(() => {
    const removedIds = new Set(removed.map((path) => path.id))
    return layerPaths.filter((path) => !removedIds.has(path.id))
  }, [layerPaths, removed])

  const sources = useMemo(
    () =>
      replaceable && isEditable
        ? foundSources
            .slice(0, MAX_SOURCES)
            .filter((source) => canShareLayer(kept, source.paths))
        : NO_SOURCES,
    [foundSources, isEditable, kept, replaceable]
  )
  // What is there keeps the size that it was given.
  const isPutIn = replaceable?.length === 0
  const {
    isOn: isFitting,
    fitted,
    fitCurrent,
  } = useFittedPart({
    glyph: selectedGlyph,
    slot,
    evidence: found?.sources ?? NO_SOURCES,
    sources: isPutIn ? sources : NO_SOURCES,
    sourceId: choice.sourceId,
  })
  const selectedSource =
    choice.sourceId === null && isPutIn
      ? (sources.find(({ glyphId }) => glyphId === fitted?.glyphId) ??
        sources[0] ??
        null)
      : (sources.find(({ glyphId }) => glyphId === choice.sourceId) ?? null)
  const added = fitted?.paths ?? selectedSource?.paths

  const isSuggested = choice.form === null && choice.sourceId === null
  useEffect(() => {
    if (!added) {
      return
    }
    setPreview({ added, removed, isSuggested })
    return () => setPreview(null)
  }, [added, isSuggested, removed, setPreview])

  const drawnForm = swapped?.form ?? slot?.form
  const batchTargets = drawnForm ? donorsByForm.get(drawnForm) : undefined
  const batchSource =
    slot &&
    drawnForm &&
    glyphId &&
    layerId &&
    isAllShown &&
    removed.length > 0 &&
    batchTargets
      ? {
          character: character ?? '',
          layerId,
          advanceWidth,
          slot: { ...slot, form: drawnForm },
          paths: removed,
          targets: batchTargets,
        }
      : null

  return {
    batchSource,
    isEditable,
    isMissing:
      slot !== null && missing.some(({ box }) => isSameBox(box, slot.box)),
    isSeparable: replaceable !== null,
    keepsStrokes: Boolean(replaceable?.length) && removed.length === 0,
    forms: (matcher?.forms ?? []).map((value) => ({
      form: value,
      isSuggested: value === slot?.form,
      isAvailable: (donorsByForm.get(value)?.length ?? 0) > 0,
    })),
    form,
    slots,
    slotIndex,
    isSearching,
    isFar,
    sources,
    smaller: found && found.search === search ? found.smaller : NONE,
    selectedSource,
    isPutIn,
    isFitting,
    fitted,
    kept,
    removed,
    selectForm: (value: string) =>
      setChoice({ ...choice, form: value, sourceId: null }),
    selectSlot: (slotIndex: number) =>
      setChoice({ ...choice, slotIndex, form: null, sourceId: null }),
    selectSource: (sourceId: string | null) =>
      setChoice({ ...choice, sourceId: sourceId ?? '' }),
    apply: () => {
      if (glyphId && form && slot && selectedSource) {
        const remember = (pathIds: string[]) =>
          rememberPlacedPart([projectId, glyphId, layerId], slot.box, {
            form,
            pathIds,
          })
        const part = fitCurrent()
        const pathIds = part
          ? putPart(glyphId, part.paths, part.others, remember)
          : replacePaths(
              glyphId,
              removed.map((path) => path.id),
              selectedSource.paths,
              remember
            )
        selectPaths(glyphId, pathIds)
        // The same part can be missing in a second place.
        const isLast = missing.every(
          ({ box }) =>
            isSameBox(box, slot.box) ||
            !slots.some((other) => isSameBox(other.box, box))
        )
        setChoice({
          slotIndex: isLast ? slotIndex : null,
          form: isLast ? choice.form : null,
          sourceId: null,
        })
      }
    },
  }
}
