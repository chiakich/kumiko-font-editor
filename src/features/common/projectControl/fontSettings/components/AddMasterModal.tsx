import { useRef, useState } from 'react'
import {
  Button,
  Dialog,
  Field,
  HStack,
  Input,
  Portal,
  Stack,
  Text,
} from '@chakra-ui/react'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogCloseButton } from '@/components/ui/dialog-close-button'
import { NativeSelect } from '@/components/ui/native-select'
import { toaster } from '@/components/ui/toaster'
import { useStore } from '@/store'
import type { FontAxis, FontData, FontSource } from '@/domain'
import {
  addMasterToProject,
  type AddMasterMethod,
} from '@/lib/project/addMasterFromBinary'
import { withDatabaseHeld } from '@/lib/project/persistence'
import {
  parseMasterCandidates,
  type MasterCandidate,
} from '@/lib/project/masterImportSource'
import {
  buildImportedMasterLayer,
  createImportedGlyphIndex,
} from '@/font/masterFromBinary'
import {
  buildCopiedMasterLayer,
  buildEmptyMasterLayer,
} from '@/font/masterLayerBuilders'
import {
  getDefaultLocation,
  getGlyphMasterLayerForSource,
  locationsMatch,
} from '@/font/designspaceLocation'
import { requireSavedDraft } from '@/hooks/useFlushCurrentDraft'
import { AxisLocationFields } from '@/features/common/projectControl/fontSettings/components/AxisLocationFields'
import { copyMasterKerning } from '@/lib/kerning/kerningPairSets'
import { isGlyphGeometryLoaded } from '@/domain/glyphGeometryState'
import {
  makeId,
  parseLocation,
  parseNumber,
  type SourceDraft,
} from '@/features/common/projectControl/fontSettings/utils/model'
import { useTranslation } from 'react-i18next'

interface AddMasterModalProps {
  axes: FontAxis[]
  sources: SourceDraft[]
  onApply: () => Promise<boolean>
  onClose: () => void
  onSettled: () => void
}

// Compute the new master's layer for each in-memory (loaded) glyph, mirroring the
// canonical write so the current view updates without a reload.
const buildLoadedGlyphLayers = (
  glyphs: FontData['glyphs'],
  method: AddMasterMethod,
  source: FontSource,
  importedGlyphs: Record<string, (typeof glyphs)[string]> | null,
  baseSourceId: string | null,
  offsetDistance: number
) => {
  const index =
    method === 'font' && importedGlyphs
      ? createImportedGlyphIndex(importedGlyphs)
      : null
  const layersByGlyphId: Record<
    string,
    NonNullable<(typeof glyphs)[string]['layers']>[string]
  > = {}
  for (const glyph of Object.values(glyphs)) {
    if (!isGlyphGeometryLoaded(glyph)) {
      continue
    }
    if (method === 'font') {
      const imported = index?.resolve(glyph)
      if (imported) {
        layersByGlyphId[glyph.id] = buildImportedMasterLayer(source, imported)
      }
      continue
    }
    const base = baseSourceId
      ? getGlyphMasterLayerForSource(glyph, baseSourceId)
      : null
    if (!base) {
      continue
    }
    layersByGlyphId[glyph.id] =
      method === 'copy'
        ? buildCopiedMasterLayer(source, base, offsetDistance)
        : buildEmptyMasterLayer(source, base)
  }
  return layersByGlyphId
}

export function AddMasterModal({
  axes,
  sources,
  onApply,
  onClose,
  onSettled,
}: AddMasterModalProps) {
  const { t } = useTranslation()
  const projectId = useStore((state) => state.projectId)
  const applyImportedMaster = useStore((state) => state.applyImportedMaster)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const folderInputRef = useRef<HTMLInputElement | null>(null)

  const [method, setMethod] = useState<AddMasterMethod>('font')
  const [name, setName] = useState('')
  const [location, setLocation] = useState<Record<string, number>>(() =>
    getDefaultLocation(axes)
  )
  const [candidates, setCandidates] = useState<MasterCandidate[]>([])
  const [candidateId, setCandidateId] = useState<string>('')
  const [createNewGlyphs, setCreateNewGlyphs] = useState(false)
  const [baseSourceId, setBaseSourceId] = useState<string>(sources[0]?.id ?? '')
  const [offsetDistance, setOffsetDistance] = useState('0')
  const [isBusy, setIsBusy] = useState(false)

  const selectedCandidate =
    candidates.find((candidate) => candidate.id === candidateId) ??
    candidates[0]

  const onFilesSelected = async (files: File[]) => {
    if (files.length === 0) {
      return
    }
    setIsBusy(true)
    try {
      const parsed = await parseMasterCandidates(files)
      setCandidates(parsed.candidates)
      const first = parsed.candidates[0]
      setCandidateId(first?.id ?? '')
      if (first) {
        setName(first.name)
        if (first.location) {
          setLocation((current) => ({ ...current, ...first.location }))
        }
      }
    } catch (error) {
      toaster.create({
        title: t('projectControl.masterImportFailed'),
        description: error instanceof Error ? error.message : String(error),
        type: 'error',
        duration: 4200,
        closable: true,
      })
    } finally {
      setIsBusy(false)
    }
  }

  const confirm = async () => {
    if (!projectId) {
      return
    }
    if (method === 'font' && !selectedCandidate) {
      return
    }
    if ((method === 'empty' || method === 'copy') && !baseSourceId) {
      return
    }
    setIsBusy(true)
    // The master is saved at once, so its axes have to be saved before it.
    if (!(await onApply())) {
      setIsBusy(false)
      return
    }
    try {
      await requireSavedDraft()
      const baseGuidelines =
        useStore.getState().fontData?.sources?.[baseSourceId]?.guidelines
      const source: FontSource = {
        id: makeId('source'),
        name: name || 'Master',
        location,
        ...(method === 'font' && selectedCandidate?.lineMetrics
          ? { lineMetricsHorizontalLayout: selectedCandidate.lineMetrics }
          : {}),
        ...(method === 'copy' && baseGuidelines
          ? { guidelines: structuredClone(baseGuidelines) }
          : {}),
      }

      const importedGlyphs = selectedCandidate?.glyphs ?? null
      const distance = parseNumber(offsetDistance) ?? 0
      const result = await withDatabaseHeld(() =>
        addMasterToProject({
          projectId,
          source,
          now: Date.now(),
          method,
          importedGlyphs: importedGlyphs ?? undefined,
          createNewGlyphs: method === 'font' ? createNewGlyphs : false,
          baseSourceId: method === 'font' ? undefined : baseSourceId,
          offsetDistance: distance,
        })
      )

      const layersByGlyphId = buildLoadedGlyphLayers(
        useStore.getState().fontData?.glyphs ?? {},
        method,
        source,
        importedGlyphs,
        method === 'font' ? null : baseSourceId,
        distance
      )
      // A copied master keeps kerning constant across the axis until edited;
      // font/empty masters start with no kerning of their own.
      const kerning =
        method === 'copy'
          ? copyMasterKerning(useStore.getState().fontData ?? {}, baseSourceId)
          : undefined
      applyImportedMaster({
        source,
        layersByGlyphId,
        newGlyphs: result.createdGlyphs,
        kerning,
      })
      toaster.create({
        title: t('projectControl.masterAdded'),
        description: t('projectControl.masterAddedDetail', {
          matched: result.matchedCount,
          created: result.createdGlyphs.length,
        }),
        type: 'success',
        duration: 4200,
        closable: true,
      })
    } catch (error) {
      toaster.create({
        title: t('projectControl.masterImportFailed'),
        description: error instanceof Error ? error.message : String(error),
        type: 'error',
        duration: 4200,
        closable: true,
      })
    } finally {
      onSettled()
    }
  }

  const sameLocation = sources.find((source) =>
    locationsMatch(parseLocation(source.locationText), location, axes)
  )

  return (
    <Dialog.Root
      open
      size="lg"
      onOpenChange={(event) => {
        if (!event.open && !isBusy) {
          onClose()
        }
      }}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content borderRadius="lg">
            <DialogCloseButton zIndex={2} />
            <Dialog.Header>
              <Dialog.Title>{t('projectControl.addMaster')}</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              <input
                ref={fileInputRef}
                type="file"
                accept=".ttf,.otf,.woff,.woff2,.glyphs"
                style={{ display: 'none' }}
                onChange={(event) => {
                  void onFilesSelected(Array.from(event.target.files ?? []))
                  event.target.value = ''
                }}
              />
              <input
                ref={folderInputRef}
                type="file"
                /* @ts-expect-error non-standard directory picker attributes */
                webkitdirectory=""
                directory=""
                multiple
                style={{ display: 'none' }}
                onChange={(event) => {
                  void onFilesSelected(Array.from(event.target.files ?? []))
                  event.target.value = ''
                }}
              />
              <Stack gap={4}>
                <Field.Root>
                  <Field.Label textStyle="label">
                    {t('projectControl.addMasterMethod')}
                  </Field.Label>
                  <NativeSelect
                    size="sm"
                    fieldProps={{
                      value: method,
                      onChange: (event) =>
                        setMethod(event.target.value as AddMasterMethod),
                    }}
                  >
                    <option value="font">
                      {t('projectControl.addMasterFromFont')}
                    </option>
                    <option value="empty">
                      {t('projectControl.addMasterEmpty')}
                    </option>
                    <option value="copy">
                      {t('projectControl.addMasterCopy')}
                    </option>
                  </NativeSelect>
                </Field.Root>

                {method === 'font' ? (
                  <Stack gap={3}>
                    <HStack gap={2}>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        {t('projectControl.chooseFile')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => folderInputRef.current?.click()}
                      >
                        {t('projectControl.chooseFolder')}
                      </Button>
                    </HStack>
                    {candidates.length > 1 ? (
                      <Field.Root>
                        <Field.Label textStyle="label">
                          {t('projectControl.chooseMaster')}
                        </Field.Label>
                        <NativeSelect
                          size="sm"
                          fieldProps={{
                            value: candidateId,
                            onChange: (event) => {
                              setCandidateId(event.target.value)
                              const next = candidates.find(
                                (candidate) =>
                                  candidate.id === event.target.value
                              )
                              if (next) {
                                setName(next.name)
                                if (next.location) {
                                  setLocation((current) => ({
                                    ...current,
                                    ...next.location,
                                  }))
                                }
                              }
                            },
                          }}
                        >
                          {candidates.map((candidate) => (
                            <option key={candidate.id} value={candidate.id}>
                              {candidate.name}
                            </option>
                          ))}
                        </NativeSelect>
                      </Field.Root>
                    ) : null}
                    <Checkbox
                      checked={createNewGlyphs}
                      onCheckedChange={(details) =>
                        setCreateNewGlyphs(details.checked === true)
                      }
                    >
                      {t('projectControl.createNewGlyphsForExtras')}
                    </Checkbox>
                  </Stack>
                ) : (
                  <Field.Root>
                    <Field.Label textStyle="label">
                      {t('projectControl.baseMaster')}
                    </Field.Label>
                    <NativeSelect
                      size="sm"
                      fieldProps={{
                        value: baseSourceId,
                        onChange: (event) =>
                          setBaseSourceId(event.target.value),
                      }}
                    >
                      {sources.map((source) => (
                        <option key={source.id} value={source.id}>
                          {source.name}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field.Root>
                )}

                {method === 'copy' ? (
                  <Field.Root>
                    <Field.Label textStyle="label">
                      {t('projectControl.outlineOffset')}
                    </Field.Label>
                    <Input
                      value={offsetDistance}
                      onChange={(event) =>
                        setOffsetDistance(event.target.value)
                      }
                    />
                  </Field.Root>
                ) : null}

                <Field.Root>
                  <Field.Label textStyle="label">
                    {t('projectControl.name')}
                  </Field.Label>
                  <Input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </Field.Root>

                {axes.length > 0 ? (
                  <AxisLocationFields
                    axes={axes}
                    location={location}
                    onChange={setLocation}
                  />
                ) : null}
                {sameLocation ? (
                  <Text fontSize="xs" color="mutedForeground">
                    {axes.length > 0
                      ? t('projectControl.masterLocationTaken', {
                          name: sameLocation.name,
                        })
                      : t('projectControl.masterNeedsAxis')}
                  </Text>
                ) : null}

                {method === 'font' ? (
                  <Text fontSize="xs" color="mutedForeground">
                    {t('projectControl.importMasterHint')}
                  </Text>
                ) : null}
              </Stack>
            </Dialog.Body>
            <Dialog.Footer gap={3}>
              <Button variant="ghost" onClick={onClose} disabled={isBusy}>
                {t('projectControl.close')}
              </Button>
              <Button
                onClick={() => void confirm()}
                loading={isBusy}
                disabled={
                  method === 'font'
                    ? !selectedCandidate
                    : !baseSourceId || sources.length === 0
                }
              >
                {t('projectControl.createMaster')}
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  )
}
