import i18n from '@/i18n'
import { toaster } from '@/components/ui/toaster'
import { zipSync } from 'fflate'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  exportCanonicalProjectAsBinary,
  exportCanonicalProjectInstanceAsBinary,
  exportCanonicalProjectAsVariableOtfs,
} from '@/lib/fontFormats/canonicalBinaryExport'
import { exportUfoAsZipBlob } from '@/lib/fontFormats/ufoZipExportWorkerClient'
import {
  createCompilerRuntimeStatus,
  deriveOpenTypeExportWarnings,
  hasBlockingExportWarnings,
  hasManagedFeatureEdits,
  mergeFeatureDiagnostics,
  needsOpenTypeFeatureCompilationForBinaryExport,
  validateFeatures,
} from '@/lib/openTypeFeatures'
import { getProjectArchiveSourceFormat } from '@/lib/project/projectArchive'
import { getGlyphsExportWarnings } from '@/lib/fontFormats/glyphsExport'
import {
  createCanonicalGlyphsPackageData,
  serializeCanonicalGlyphsProjectToBlob,
} from '@/lib/fontFormats/canonicalGlyphsExport'
import { requireSavedDraft } from '@/hooks/useFlushCurrentDraft'
import { markKumikoProjectExportClean } from '@/lib/project/kumikoProjectPersistence'
import { canUseCanonicalUfoZipExport } from '@/features/common/fontExport/exportDraftPolicy'
import {
  createFontExportErrorReport,
  type FontExportErrorReport,
} from '@/features/common/fontExport/exportErrorReport'
import { listVariableFontParts } from '@/lib/fontFormats/variableFontParts'
import { useStore } from '@/store'
import type {
  FontExportFormat,
  FontExportOptions,
} from '@/features/common/fontExport/ExportFontModal'
import type { BinaryFontExportFormat } from '@/lib/fontFormats/fontBinaryFormat'
import type { FontExportInstance } from '@/domain'

const triggerBlobDownload = (blob: Blob, fileName: string) => {
  const href = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = href
  anchor.download = fileName
  anchor.click()
  URL.revokeObjectURL(href)
}

const blobToUint8Array = async (blob: Blob) =>
  new Uint8Array(await blob.arrayBuffer())

const makeZipBlob = (files: Record<string, Uint8Array>) => {
  const zipBytes = zipSync(files)
  const zipBuffer = new ArrayBuffer(zipBytes.byteLength)
  new Uint8Array(zipBuffer).set(zipBytes)
  return new Blob([zipBuffer], { type: 'application/zip' })
}

const binaryFormats = new Set<FontExportFormat>(['ttf', 'otf', 'woff', 'woff2'])

const isBinaryFormat = (
  format: FontExportFormat
): format is BinaryFontExportFormat => binaryFormats.has(format)

const needsFeatureCompileRuntime = (format: FontExportFormat) =>
  isBinaryFormat(format) || format === 'variable-otf'

// The variable OTF build (bake masters + fontTools varLib merge in a worker) is
// the slowest step with no fine-grained progress, so give it a distinct label
// instead of the generic spinner text to signal it is still working.
const exportStageLabelForFormat = (format: FontExportFormat): string => {
  if (format === 'variable-otf') {
    return i18n.t('fontExport.exportingVariable')
  }
  if (format === 'zip') {
    return i18n.t('fontExport.exportingUfo')
  }
  return i18n.t('fontExport.exporting')
}

const sanitizeFileStem = (value: string, fallback: string) => {
  const sanitized = value
    .trim()
    .replace(/\.(otf|ttf|woff2?|ufo)$/i, '')
    .replace(/[/\\?%*:|"<>]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
  return sanitized || fallback
}

const getInstanceFileName = (
  baseFileName: string,
  instance: FontExportInstance,
  format: BinaryFontExportFormat
) => {
  const sourceName =
    instance.fileName ||
    `${baseFileName}-${instance.styleName || instance.name || instance.id}`
  return `${sanitizeFileStem(sourceName, instance.id)}.${format}`
}

interface ExportAsset {
  blob: Blob
  fileName: string
  label: string
  totalGlyphs: number | null
  warnings?: Array<{ code: string }>
}

export function useFontExport({ isModalOpen }: { isModalOpen: boolean }) {
  const { t } = useTranslation()
  const [isExporting, setIsExporting] = useState(false)
  const [exportProgress, setExportProgress] = useState<{
    completed: number
    total: number
  } | null>(null)
  const [exportErrorReport, setExportErrorReport] =
    useState<FontExportErrorReport | null>(null)
  const [exportStageLabel, setExportStageLabel] = useState<string | null>(null)
  const fontData = useStore((state) => state.fontData)
  const projectId = useStore((state) => state.projectId)
  const projectTitle = useStore((state) => state.projectTitle)
  const persistenceStatus = useStore((state) => state.persistenceStatus)
  const compilerRuntimeStatus = useMemo(() => createCompilerRuntimeStatus(), [])
  const openTypeExportWarnings = useMemo(
    () =>
      isModalOpen && fontData?.openTypeFeatures
        ? deriveOpenTypeExportWarnings(fontData.openTypeFeatures, {
            compilerRuntimeStatus,
            diagnostics: mergeFeatureDiagnostics(
              fontData.openTypeFeatures.diagnostics,
              validateFeatures(fontData.openTypeFeatures, fontData)
            ),
            hasGeneratedFeatureEdits: hasManagedFeatureEdits(
              fontData.openTypeFeatures
            ),
          })
        : [],
    [compilerRuntimeStatus, fontData, isModalOpen]
  )
  const hasBlockingOpenTypeWarnings = hasBlockingExportWarnings(
    openTypeExportWarnings
  )
  const glyphsExportWarnings = useMemo(
    () => (isModalOpen && fontData ? getGlyphsExportWarnings(fontData, 3) : []),
    [fontData, isModalOpen]
  )

  const canExport = Boolean(
    isModalOpen &&
    fontData &&
    projectId &&
    !isExporting &&
    persistenceStatus !== 'error'
  )
  // The option would hard-fail on click otherwise.
  const canExportVariableFont = useMemo(
    () =>
      Boolean(
        fontData &&
        listVariableFontParts(fontData).some(({ isVariable }) => isVariable)
      ),
    [fontData]
  )
  const loadingText = exportProgress
    ? i18n.t('fontExport.exportingCount', exportProgress)
    : (exportStageLabel ?? i18n.t('fontExport.exporting'))
  const exportFont = async (
    formats: FontExportFormat[],
    options: FontExportOptions = {}
  ) => {
    const selectedFormats = Array.from(new Set(formats))
    if (
      !fontData ||
      !projectId ||
      isExporting ||
      persistenceStatus === 'error' ||
      selectedFormats.length === 0 ||
      (hasBlockingOpenTypeWarnings &&
        !options.withoutFeatures &&
        selectedFormats.some(needsFeatureCompileRuntime))
    ) {
      return
    }

    try {
      setIsExporting(true)
      setExportErrorReport(null)
      await requireSavedDraft()

      const sourceFormat = getProjectArchiveSourceFormat()
      const usesSourceBackedUfoZipExport =
        canUseCanonicalUfoZipExport(sourceFormat)
      const { withoutFeatures = false } = options
      const shouldMarkProjectExportClean = selectedFormats.some((format) =>
        needsFeatureCompileRuntime(format)
          ? !withoutFeatures
          : format !== 'zip' || !usesSourceBackedUfoZipExport
      )
      const selectedGlyphs3Formats = selectedFormats.filter(
        (format) => format === 'glyphs3' || format === 'glyphspackage'
      )
      const selectedFeatureCompiledFormats = selectedFormats.filter(
        needsFeatureCompileRuntime
      )
      if (
        fontData.openTypeFeatures &&
        !withoutFeatures &&
        selectedFeatureCompiledFormats.length > 0 &&
        needsOpenTypeFeatureCompilationForBinaryExport(
          fontData.openTypeFeatures,
          {
            hasGeneratedFeatureEdits: hasManagedFeatureEdits(
              fontData.openTypeFeatures
            ),
          }
        ) &&
        !compilerRuntimeStatus.canCompile
      ) {
        throw new Error(compilerRuntimeStatus.message)
      }

      const baseFileName = projectTitle || projectId
      const exportableInstancesById = new Map(
        (fontData.exportInstances ?? [])
          .filter((instance) => instance.export !== false)
          .map((instance) => [instance.id, instance])
      )
      const selectedInstanceIds = (options.instanceIds ?? []).filter(
        (instanceId) => exportableInstancesById.has(instanceId)
      )
      const includeDefaultBinary = options.includeDefaultBinary !== false

      const skippedVariableNames: string[] = []
      const overlappingNames = new Set<string>()
      const staticOptions = {
        withoutFeatures,
        onProgress: setExportProgress,
        onOverlapsKept: (names: string[]) =>
          names.forEach((name) => overlappingNames.add(name)),
      }

      const buildExportAssets = async (
        format: FontExportFormat
      ): Promise<ExportAsset[]> => {
        // Glyphs export streams from Kumiko's canonical records.
        if (format === 'glyphs2' || format === 'glyphs3') {
          const result = await serializeCanonicalGlyphsProjectToBlob({
            projectId,
            formatVersion: format === 'glyphs3' ? 3 : 2,
          })
          return [
            {
              blob: result.blob,
              fileName: `${baseFileName}-glyphs${format === 'glyphs3' ? '3' : '2'}.glyphs`,
              label: format === 'glyphs3' ? 'Glyphs 3' : 'Glyphs 2',
              totalGlyphs: result.totalGlyphs,
              warnings: result.warnings,
            },
          ]
        }

        if (format === 'glyphspackage') {
          const packageData = await createCanonicalGlyphsPackageData({
            projectId,
          })
          const files: Record<string, Uint8Array> = {}
          const encoder = new TextEncoder()
          for (const [innerPath, text] of Object.entries(packageData.files)) {
            files[`${packageData.packageName}/${innerPath}`] =
              encoder.encode(text)
          }
          return [
            {
              blob: makeZipBlob(files),
              fileName: `${baseFileName}.glyphspackage.zip`,
              label: 'Glyphs Package',
              totalGlyphs: packageData.totalGlyphs,
              warnings: packageData.warnings,
            },
          ]
        }

        if (isBinaryFormat(format)) {
          const assets: ExportAsset[] = []
          if (includeDefaultBinary) {
            assets.push({
              blob: await exportCanonicalProjectAsBinary({
                projectId,
                format,
                ...staticOptions,
              }),
              fileName: `${baseFileName}.${format}`,
              label: format.toUpperCase(),
              totalGlyphs: null,
            })
          }

          for (const instanceId of selectedInstanceIds) {
            const instance = exportableInstancesById.get(instanceId)
            if (!instance) {
              continue
            }
            assets.push({
              blob: await exportCanonicalProjectInstanceAsBinary({
                projectId,
                format,
                instanceId,
                ...staticOptions,
              }),
              fileName: getInstanceFileName(baseFileName, instance, format),
              label: `${format.toUpperCase()} ${instance.styleName || instance.name}`,
              totalGlyphs: null,
            })
          }

          return assets
        }

        if (format === 'variable-otf') {
          const { fonts, skippedNames } =
            await exportCanonicalProjectAsVariableOtfs({
              projectId,
              withoutFeatures,
            })
          skippedVariableNames.push(...skippedNames)
          return fonts.map(({ name, blob }) => ({
            blob,
            fileName: name
              ? `${sanitizeFileStem(`${baseFileName}-${name}`, projectId)}-Variable.otf`
              : `${baseFileName}-Variable.otf`,
            label: 'Variable OTF',
            totalGlyphs: null,
          }))
        }

        if (format === 'zip') {
          const result = await exportUfoAsZipBlob({
            projectId,
            markClean: usesSourceBackedUfoZipExport,
            onProgress: setExportProgress,
          })
          return [
            {
              blob: result.blob,
              fileName:
                sourceFormat === 'designspace'
                  ? `${baseFileName}.designspace.zip`
                  : `${baseFileName}.ufo.zip`,
              label:
                sourceFormat === 'designspace'
                  ? 'Designspace + UFO'
                  : 'UFO ZIP',
              totalGlyphs: result.totalGlyphs,
            },
          ]
        }

        throw new Error(`Unsupported export format: ${format}`)
      }

      const assets: ExportAsset[] = []
      for (const format of selectedFormats) {
        setExportStageLabel(exportStageLabelForFormat(format))
        assets.push(...(await buildExportAssets(format)))
      }
      if (assets.length === 0) {
        throw new Error(i18n.t('fontExport.nothingChosen'))
      }

      if (assets.length === 1) {
        triggerBlobDownload(assets[0].blob, assets[0].fileName)
      } else {
        const files: Record<string, Uint8Array> = {}
        for (const asset of assets) {
          files[asset.fileName] = await blobToUint8Array(asset.blob)
        }
        triggerBlobDownload(makeZipBlob(files), `${baseFileName}-exports.zip`)
      }

      if (shouldMarkProjectExportClean) {
        await markKumikoProjectExportClean(projectId)
      }

      const glyphs3WarningCount =
        selectedGlyphs3Formats.length > 0
          ? assets.reduce(
              (count, asset) =>
                count +
                (asset.warnings?.filter(
                  (warning) =>
                    warning.code === 'glyphs3-shear-transform-unverified'
                ).length ?? 0),
              0
            )
          : 0
      if (glyphs3WarningCount > 0) {
        toaster.create({
          title: i18n.t('fontExport.transformTitle'),
          description: i18n.t('fontExport.transformCount', {
            count: glyphs3WarningCount,
          }),
          type: 'warning',
          duration: 5200,
          closable: true,
        })
      }

      if (skippedVariableNames.length > 0) {
        toaster.create({
          title: i18n.t('fontExport.notVariableTitle'),
          description: i18n.t('fontExport.notVariableDescription', {
            names: skippedVariableNames
              .map((name) => name || i18n.t('fontExport.defaultStyle'))
              .join(i18n.t('fontExport.nameSeparator')),
          }),
          type: 'warning',
          duration: 5200,
          closable: true,
        })
      }

      if (overlappingNames.size > 0) {
        const names = [...overlappingNames]
        toaster.create({
          title: t(
            names.length > 3
              ? 'fontExport.overlapsKeptMany'
              : 'fontExport.overlapsKept',
            {
              count: names.length,
              names: names.slice(0, 3).join(t('fontExport.nameSeparator')),
            }
          ),
          description: t('fontExport.overlapsKeptHint'),
          type: 'info',
          duration: 5200,
          closable: true,
        })
      }

      const totalUfoGlyphs = assets.find(
        (asset) => asset.totalGlyphs !== null
      )?.totalGlyphs
      toaster.create({
        title:
          assets.length > 1
            ? i18n.t('fontExport.exportedZip')
            : i18n.t('fontExport.exportedFormat', { format: assets[0].label }),
        description:
          totalUfoGlyphs != null
            ? i18n.t('fontExport.exportedGlyphs', {
                count: totalUfoGlyphs,
                files: assets.length,
              })
            : i18n.t('fontExport.exportedFiles', { count: assets.length }),
        type: 'success',
        duration: 2400,
        closable: true,
      })
    } catch (error) {
      const report = createFontExportErrorReport(
        error,
        selectedFormats,
        options
      )
      setExportErrorReport(report)
      toaster.create({
        title: i18n.t('fontExport.failed'),
        description: report.message,
        type: 'error',
        duration: 3200,
        closable: true,
      })
      console.warn('Font export failed.', error)
    } finally {
      setIsExporting(false)
      setExportProgress(null)
      setExportStageLabel(null)
    }
  }

  return {
    canExport,
    exportFont,
    openTypeExportWarnings,
    glyphsExportWarnings,
    exportInstances: fontData?.exportInstances ?? [],
    canExportVariableFont,
    exportErrorReport,
    closeExportErrorReport: () => setExportErrorReport(null),
    retryExportWithoutFeatures:
      exportErrorReport && fontData?.openTypeFeatures
        ? () =>
            void exportFont(exportErrorReport.formats, {
              ...exportErrorReport.options,
              withoutFeatures: true,
            })
        : undefined,
    isExporting,
    loadingText,
    exportProgress,
    sourceFormat: getProjectArchiveSourceFormat(),
  }
}
