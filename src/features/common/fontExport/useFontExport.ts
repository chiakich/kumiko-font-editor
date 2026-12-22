import { toaster } from '@/components/ui/toaster'
import { zipSync } from 'fflate'
import { useMemo, useState } from 'react'
import {
  exportCanonicalProjectAsBinary,
  exportCanonicalProjectInstanceAsBinary,
  exportCanonicalProjectAsVariableOtf,
} from '@/lib/fontFormats/canonicalBinaryExport'
import { exportUfoAsZipBlob } from '@/lib/fontFormats/ufoZipExportWorkerClient'
import {
  createEmptyOpenTypeFeaturesState,
  createCompilerRuntimeStatus,
  createFontFingerprint,
  deriveOpenTypeExportWarnings,
  type ExportPolicy,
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
import { flushPendingDraft } from '@/lib/project/flushPendingDraft'
import { markKumikoProjectExportClean } from '@/lib/project/kumikoProjectPersistence'
import { createProjectUiStateSnapshot } from '@/lib/project/projectUiState'
import { canUseCanonicalUfoZipExport } from '@/features/common/fontExport/exportDraftPolicy'
import {
  createFontExportErrorReport,
  type FontExportErrorReport,
} from '@/features/common/fontExport/exportErrorReport'
import { locationsMatch } from '@/font/designspaceLocation'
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
    return '正在建立 Variable OTF（合併 master 中，可能需要數十秒）...'
  }
  if (format === 'zip') {
    return '正在匯出 UFO...'
  }
  return '匯出中...'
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
  const [isExporting, setIsExporting] = useState(false)
  const [ufoExportProgress, setUfoExportProgress] = useState<{
    completed: number
    total: number
    phase?: 'write' | 'zip'
  } | null>(null)
  const [exportErrorReport, setExportErrorReport] =
    useState<FontExportErrorReport | null>(null)
  const [exportStageLabel, setExportStageLabel] = useState<string | null>(null)
  const fontData = useStore((state) => state.fontData)
  const projectId = useStore((state) => state.projectId)
  const projectTitle = useStore((state) => state.projectTitle)
  const selectedLayerId = useStore((state) => state.selectedLayerId)
  const selectedGlyphId = useStore((state) => state.selectedGlyphId)
  const activeMasterId = useStore((state) => state.activeMasterId)
  const editLocation = useStore((state) => state.editLocation)
  const overviewSectionId = useStore((state) => state.overviewSectionId)
  const overviewTopGlyphId = useStore((state) => state.overviewTopGlyphId)
  const overviewGridState = useStore((state) => state.overviewGridState)
  const dirtyGlyphIds = useStore((state) => state.dirtyGlyphIds)
  const deletedGlyphIds = useStore((state) => state.deletedGlyphIds)
  const persistenceQueue = useStore((state) => state.persistenceQueue)
  const persistenceStatus = useStore((state) => state.persistenceStatus)
  const glyphEditTimes = useStore((state) => state.glyphEditTimes)
  const markDraftSaved = useStore((state) => state.markDraftSaved)
  const setPersistenceStatus = useStore((state) => state.setPersistenceStatus)
  const updateFontSettings = useStore((state) => state.updateFontSettings)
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
    persistenceStatus !== 'error' &&
    !hasBlockingOpenTypeWarnings
  )
  const hasVariableDefaultSource = useMemo(() => {
    const axes = fontData?.axes?.axes ?? []
    const sources = Object.values(fontData?.sources ?? {})
    if (axes.length === 0 || sources.length === 0) {
      return false
    }
    const defaultLocation = Object.fromEntries(
      axes.map((axis) => [axis.name, axis.defaultValue])
    )
    return sources.some((source) =>
      locationsMatch(source.location, defaultLocation, axes)
    )
  }, [fontData])
  // Only offer variable OTF when the build can actually succeed: at least one
  // axis, more than one source, and a source at the axis defaults (varLib needs
  // a default master). Otherwise the option would hard-fail on click.
  const canExportVariableFont = Boolean(
    fontData?.axes?.axes.length &&
    Object.keys(fontData.sources ?? {}).length > 1 &&
    hasVariableDefaultSource
  )
  const loadingText = ufoExportProgress
    ? ufoExportProgress.phase === 'zip'
      ? `壓縮中 ${ufoExportProgress.completed}/${ufoExportProgress.total}`
      : `匯出中 ${ufoExportProgress.completed}/${ufoExportProgress.total}`
    : (exportStageLabel ?? '匯出中...')
  const exportPolicy =
    fontData?.openTypeFeatures?.exportPolicy ?? 'rebuild-managed-layout-tables'

  const setExportPolicy = (policy: ExportPolicy) => {
    if (!fontData) {
      return
    }
    const openTypeFeatures =
      fontData.openTypeFeatures ??
      createEmptyOpenTypeFeaturesState(createFontFingerprint(fontData))
    updateFontSettings({
      openTypeFeatures: {
        ...openTypeFeatures,
        exportPolicy: policy,
      },
    })
  }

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
      hasBlockingOpenTypeWarnings ||
      selectedFormats.length === 0
    ) {
      return
    }

    try {
      setIsExporting(true)
      setExportErrorReport(null)
      await flushPendingDraft({
        projectId,
        projectTitle: projectTitle || projectId,
        fontData,
        projectQueued: persistenceQueue.projectQueued,
        uiStateQueued: persistenceQueue.uiStateQueued,
        projectUiState: createProjectUiStateSnapshot({
          selectedGlyphId,
          selectedLayerId,
          activeMasterId,
          editLocation,
          overviewSectionId,
          overviewTopGlyphId,
          overviewGridState,
        }),
        dirtyGlyphIds,
        deletedGlyphIds,
        persistenceRevision: persistenceQueue.revision,
        glyphEditTimes,
        selectedLayerId,
        setPersistenceStatus,
        markDraftSaved,
      })

      const sourceFormat = getProjectArchiveSourceFormat()
      const usesSourceBackedUfoZipExport =
        canUseCanonicalUfoZipExport(sourceFormat)
      const shouldMarkProjectExportClean = selectedFormats.some(
        (format) => format !== 'zip' || !usesSourceBackedUfoZipExport
      )
      const selectedGlyphs3Formats = selectedFormats.filter(
        (format) => format === 'glyphs3' || format === 'glyphspackage'
      )
      const selectedFeatureCompiledFormats = selectedFormats.filter(
        needsFeatureCompileRuntime
      )
      if (
        fontData.openTypeFeatures &&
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
              blob: await exportCanonicalProjectAsBinary({ projectId, format }),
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
              }),
              fileName: getInstanceFileName(baseFileName, instance, format),
              label: `${format.toUpperCase()} ${instance.styleName || instance.name}`,
              totalGlyphs: null,
            })
          }

          return assets
        }

        if (format === 'variable-otf') {
          return [
            {
              blob: await exportCanonicalProjectAsVariableOtf({ projectId }),
              fileName: `${baseFileName}-Variable.otf`,
              label: 'Variable OTF',
              totalGlyphs: null,
            },
          ]
        }

        if (format === 'zip') {
          const result = await exportUfoAsZipBlob({
            projectId,
            markClean: usesSourceBackedUfoZipExport,
            onProgress: setUfoExportProgress,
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
        throw new Error('請選擇至少一個要匯出的字型檔案。')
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
          title: 'Glyphs export warning',
          description: `匯出的 Glyphs 3 資料包含 ${glyphs3WarningCount} 個 sheared component，已用 matrix transform 保留；請在 Glyphs 重新開啟確認。`,
          type: 'warning',
          duration: 5200,
          closable: true,
        })
      }

      const totalUfoGlyphs = assets.find(
        (asset) => asset.totalGlyphs !== null
      )?.totalGlyphs
      toaster.create({
        title: assets.length > 1 ? '已匯出 ZIP' : `已匯出 ${assets[0].label}`,
        description:
          totalUfoGlyphs != null
            ? `已匯出 ${assets.length} 個檔案，包含 ${totalUfoGlyphs} 個 glyph。`
            : `已匯出 ${assets.length} 個檔案。`,
        type: 'success',
        duration: 2400,
        closable: true,
      })
    } catch (error) {
      const report = createFontExportErrorReport(error, selectedFormats)
      setExportErrorReport(report)
      toaster.create({
        title: '匯出失敗',
        description: report.message,
        type: 'error',
        duration: 3200,
        closable: true,
      })
      console.warn('Font export failed.', error)
    } finally {
      setIsExporting(false)
      setUfoExportProgress(null)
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
    exportPolicy,
    setExportPolicy,
    exportErrorReport,
    closeExportErrorReport: () => setExportErrorReport(null),
    isExporting,
    loadingText,
    ufoExportProgress,
    sourceFormat: getProjectArchiveSourceFormat(),
  }
}
