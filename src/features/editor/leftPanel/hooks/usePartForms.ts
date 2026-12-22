import { useEffect, useMemo, useState } from 'react'
import {
  activeLayer,
  type FontData,
  type GlyphData,
  type PathData,
} from '@/domain'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import { isInterpolatedGlyphLocation } from '@/font/designspaceLocation'
import { getFontVerticalBox } from '@/lib/components/componentAssembly'
import {
  canShareLayer,
  cutPartFromDonor,
  findReplaceablePart,
  keepConsistentCuts,
  placePart,
  rankPartDonors,
  type PartDonor,
} from '@/lib/components/partReplacement'
import {
  findPartSlots,
  getRadicalForms,
  type PartSlot,
} from '@/lib/components/radicalForms'
import { getGlyphCharacter } from '@/lib/glyph/glyphRelations'
import {
  getGlyphwikiCompositionMap,
  type GlyphwikiPartPlacement,
} from '@/lib/glyph/glyphwikiComposition'
import {
  canonicalizeComponent,
  getGlyphwikiVariantMap,
} from '@/lib/glyph/glyphwikiVariants'
import { loadProjectGlyphGeometryClosure } from '@/lib/project/projectRepository'
import { useStore } from '@/store'

const MAX_SOURCES = 6
const MAX_TRIED_SOURCES = 24

const EMPTY_PATHS: PathData[] = []

// A swapped-in form may not fill the slot, so its outlines are remembered.
const swappedPathIds = new Map<string, string[]>()

interface PartDatasets {
  compositionMap: Map<string, GlyphwikiPartPlacement[]>
  variantMap: Map<string, string>
}

export interface PartSource {
  glyphId: string
  paths: PathData[]
}

const usePartDatasets = () => {
  const [datasets, setDatasets] = useState<PartDatasets | null>(null)
  useEffect(() => {
    let cancelled = false
    void Promise.all([
      getGlyphwikiCompositionMap(),
      getGlyphwikiVariantMap().catch(() => new Map<string, string>()),
    ])
      .then(([compositionMap, variantMap]) => {
        if (!cancelled) {
          setDatasets({ compositionMap, variantMap })
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])
  return datasets
}

const frameOf = (
  fontData: Pick<FontData, 'unitsPerEm' | 'lineMetricsHorizontalLayout'>,
  advanceWidth: number
) => ({
  advanceWidth: advanceWidth || (fontData.unitsPerEm ?? 1000),
  verticalBox: getFontVerticalBox(fontData),
})

const loadGlyphs = async (projectId: string, glyphIds: string[]) => {
  const inMemory = useStore.getState().fontData?.glyphs ?? {}
  const missing = glyphIds.filter(
    (id) => inMemory[id] && !isGlyphGeometryLoaded(inMemory[id])
  )
  const loaded = new Map(
    (missing.length > 0
      ? await loadProjectGlyphGeometryClosure(projectId, missing)
      : []
    ).map((glyph) => [glyph.id, glyph])
  )
  return glyphIds.map((id) => loaded.get(id) ?? inMemory[id])
}

// With several masters, another master's outline would have the wrong weight.
const donorLayerOf = (
  glyph: GlyphData | undefined,
  layerId: string,
  fontData: FontData
) => {
  if (!glyph || !isGlyphGeometryLoaded(glyph)) {
    return null
  }
  const isMultiMaster = Object.keys(fontData.sources ?? {}).length > 1
  return glyph.layers?.[layerId] ?? (isMultiMaster ? null : activeLayer(glyph))
}

const findSources = async (input: {
  projectId: string
  fontData: FontData
  form: string
  donors: PartDonor[]
  target: PartSlot
  layerId: string
  advanceWidth: number
}) => {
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
    const layer = donorLayerOf(glyphs[index], input.layerId, fontData)
    if (!layer || layer.componentRefs.length > 0) {
      return []
    }
    const frame = frameOf(fontData, layer.metrics.width)
    const part = cutPartFromDonor(layer.paths, donor.slot, frame)
    return part
      ? [
          {
            glyphId: donor.glyphId,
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
  ).slice(0, MAX_SOURCES)
}

export function usePartForms(
  selectedGlyph: GlyphData | null,
  component: string | null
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
  const setPreview = useStore((state) => state.setPartReplacementPreview)
  const [choice, setChoice] = useState<{
    slotIndex: number
    form: string | null
    sourceId: string | null
  }>({ slotIndex: 0, form: null, sourceId: null })

  const glyphId = selectedGlyph?.id ?? null
  const character = getGlyphCharacter(selectedGlyph)
  const layer =
    selectedGlyph && isGlyphGeometryLoaded(selectedGlyph)
      ? activeLayer(selectedGlyph)
      : null
  const layerId = layer?.id ?? null
  const advanceWidth = layer?.metrics.width ?? 0
  const layerPaths = layer?.paths ?? EMPTY_PATHS

  const matcher = useMemo(() => {
    if (!datasets || !component) {
      return null
    }
    const canon = (value: string) =>
      canonicalizeComponent(datasets.variantMap, value)
    const forms = getRadicalForms(canon(component))
    return {
      forms,
      toForm: (value: string) => {
        const form = canon(value)
        return forms.includes(form) ? form : null
      },
    }
  }, [component, datasets])

  const slots = useMemo(
    () =>
      datasets && matcher && character
        ? findPartSlots(datasets.compositionMap, character, matcher.toForm)
        : [],
    [character, datasets, matcher]
  )
  const slot = slots[choice.slotIndex] ?? null

  const donorsByForm = useMemo(() => {
    if (!datasets || !matcher || !slot || glyphCount === 0) {
      return new Map<string, PartDonor[]>()
    }
    // Read once per search: outlines change on every edit, characters do not.
    const glyphs = Object.values(useStore.getState().fontData?.glyphs ?? {})
    return rankPartDonors(
      glyphs.flatMap((glyph) => {
        const donor = glyph.id === glyphId ? null : getGlyphCharacter(glyph)
        const donorSlots = donor
          ? findPartSlots(datasets.compositionMap, donor, matcher.toForm)
          : []
        return donorSlots.length > 0
          ? [{ glyphId: glyph.id, slots: donorSlots }]
          : []
      }),
      slot
    )
  }, [datasets, glyphCount, glyphId, matcher, slot])

  const form = choice.form ?? slot?.form ?? null
  const search = useMemo(() => {
    const donors = form ? donorsByForm.get(form) : undefined
    return form && donors && slot && layerId
      ? { form, donors, target: slot, layerId, advanceWidth }
      : null
  }, [advanceWidth, donorsByForm, form, layerId, slot])

  const [found, setFound] = useState<{
    search: typeof search
    sources: PartSource[]
  } | null>(null)
  useEffect(() => {
    const fontData = useStore.getState().fontData
    if (!projectId || !fontData || !search) {
      return
    }
    let cancelled = false
    void findSources({ projectId, fontData, ...search })
      .catch(() => [])
      .then((sources) => {
        if (!cancelled) {
          setFound({ search, sources })
        }
      })
    return () => {
      cancelled = true
    }
  }, [projectId, search])

  const swapKey = [
    projectId,
    glyphId,
    layerId,
    matcher?.forms.join(''),
    choice.slotIndex,
  ].join('/')
  const hasComponentRefs = Boolean(layer?.componentRefs.length)
  const replaceable = useMemo(() => {
    if (!slot || hasComponentRefs) {
      return null
    }
    const swappedIds = swappedPathIds.get(swapKey)
    const swapped = layerPaths.filter((path) => swappedIds?.includes(path.id))
    return swappedIds && swapped.length === swappedIds.length
      ? swapped
      : findReplaceablePart(
          layerPaths,
          slot,
          frameOf({ unitsPerEm, lineMetricsHorizontalLayout }, advanceWidth)
        )
  }, [
    advanceWidth,
    hasComponentRefs,
    layerPaths,
    lineMetricsHorizontalLayout,
    slot,
    swapKey,
    unitsPerEm,
  ])
  const removed = replaceable ?? EMPTY_PATHS
  const kept = useMemo(() => {
    const removedIds = new Set(removed.map((path) => path.id))
    return layerPaths.filter((path) => !removedIds.has(path.id))
  }, [layerPaths, removed])

  const isSearching = search !== null && found?.search !== search
  const sources = useMemo(
    () =>
      replaceable && isEditable && found && found.search === search
        ? found.sources.filter((source) => canShareLayer(kept, source.paths))
        : [],
    [found, isEditable, kept, replaceable, search]
  )
  const selectedSource =
    sources.find((source) => source.glyphId === choice.sourceId) ?? null

  useEffect(() => {
    if (!selectedSource) {
      return
    }
    setPreview({ added: selectedSource.paths, removed })
    return () => setPreview(null)
  }, [removed, selectedSource, setPreview])

  return {
    isEditable,
    isSeparable: replaceable !== null,
    forms: (matcher?.forms ?? []).map((value) => ({
      form: value,
      isSuggested: value === slot?.form,
      isAvailable: (donorsByForm.get(value)?.length ?? 0) > 0,
    })),
    form,
    slots,
    slotIndex: choice.slotIndex,
    isSearching,
    sources,
    selectedSource,
    kept,
    removed,
    selectForm: (value: string) =>
      setChoice({ ...choice, form: value, sourceId: null }),
    selectSlot: (slotIndex: number) =>
      setChoice({ ...choice, slotIndex, form: null, sourceId: null }),
    selectSource: (sourceId: string | null) =>
      setChoice({ ...choice, sourceId }),
    apply: () => {
      if (glyphId && selectedSource) {
        swappedPathIds.set(
          swapKey,
          replacePaths(
            glyphId,
            removed.map((path) => path.id),
            selectedSource.paths
          )
        )
        setChoice({ ...choice, sourceId: null })
      }
    },
  }
}
