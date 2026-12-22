import { Button, Tabs } from '@chakra-ui/react'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { TabbedModal } from '@/components/shared/TabbedModal'
import { useMemo, useState } from 'react'
import { FontBasicsTab } from '@/features/common/projectControl/fontSettings/components/FontBasicsTab'
import { FontExportsTab } from '@/features/common/projectControl/fontSettings/components/FontExportsTab'
import { FontFeaturesTab } from '@/features/common/projectControl/fontSettings/components/FontFeaturesTab'
import { FontOtherTab } from '@/features/common/projectControl/fontSettings/components/FontOtherTab'
import { FontSourcesTab } from '@/features/common/projectControl/fontSettings/components/FontSourcesTab'
import { FontSupplementalTab } from '@/features/common/projectControl/fontSettings/components/FontSupplementalTab'
import {
  buildFontInfoFromDrafts,
  getInitialSettings,
  listAxisNames,
  listRenamedAxes,
  parseInteger,
  parseJsonArray,
  parseJsonRecord,
  parseLocation,
  renameDraftLocations,
  renameMappingsText,
  stringifyJson,
  toAxisDrafts,
  toExportDrafts,
  toFontAxes,
  toFontInfoDraft,
  toOpenTypeDraft,
  toSourceDrafts,
} from '@/features/common/projectControl/fontSettings/utils/model'
import { defaultFontAxes } from '@/lib/fontFormats/fontInfoSettings'
import {
  createEmptyOpenTypeFeaturesState,
  createFontFingerprint,
} from '@/lib/openTypeFeatures'
import { useAxisNamingDraft } from '@/features/common/projectControl/fontSettings/hooks/useAxisNamingDraft'
import type { RenamedAxes } from '@/font/renameAxes'
import type { CrossAxisMapping, FontData, FontProjectSettings } from '@/domain'
import { useTranslation } from 'react-i18next'

interface FontSettingsModalProps {
  fontData: FontData | null
  isOpen: boolean
  projectTitle: string
  onClose: () => void
  onSave: (
    update: Partial<FontData>,
    renamedAxes: RenamedAxes
  ) => Promise<boolean>
}

export function FontSettingsModal({
  fontData,
  isOpen,
  projectTitle,
  onClose,
  onSave,
}: FontSettingsModalProps) {
  const { t } = useTranslation()
  const tabLabels = useMemo(
    () => [
      t('projectControl.fontSettingsTabBasics'),
      t('projectControl.fontSettingsTabMasters'),
      t('projectControl.fontSettingsTabExports'),
      t('projectControl.fontSettingsTabOpenType'),
      t('projectControl.fontSettingsTabOther'),
      t('projectControl.fontSettingsTabSupplemental'),
    ],
    [t]
  )

  const fontInfo = fontData?.fontInfo
  const initialAxes = fontData?.axes ?? defaultFontAxes
  const initialSettings = getInitialSettings(fontData)

  const [activeTabIndex, setActiveTabIndex] = useState(0)
  const [generalDraft, setGeneralDraft] = useState(() =>
    toFontInfoDraft(fontInfo)
  )
  const [openTypeDraft, setOpenTypeDraft] = useState(() =>
    toOpenTypeDraft(fontInfo)
  )
  const [localizedNames, setLocalizedNames] = useState(
    () => fontInfo?.localizedNames ?? {}
  )
  const [unitsPerEm, setUnitsPerEm] = useState(() =>
    String(fontData?.unitsPerEm ?? '')
  )
  const [axes, setAxes] = useState(() => toAxisDrafts(initialAxes.axes))
  const [initialAxisDrafts] = useState(axes)
  const [initialAxisNames] = useState(() => listAxisNames(axes))
  const renamedAxes = listRenamedAxes(initialAxisNames, axes)
  const [mappingsText, setMappingsText] = useAxisNamingDraft(
    () => stringifyJson(initialAxes.mappings),
    axes,
    renameMappingsText
  )
  const [customParametersText, setCustomParametersText] = useState(() =>
    stringifyJson(initialSettings.customParameters)
  )
  const [sources, setSources] = useAxisNamingDraft(
    () => toSourceDrafts(fontData),
    axes,
    renameDraftLocations
  )
  const [exports, setExports] = useAxisNamingDraft(
    () => toExportDrafts(fontData),
    axes,
    renameDraftLocations
  )
  const [openTypeFeatures, setOpenTypeFeatures] = useState(
    () =>
      fontData?.openTypeFeatures ??
      createEmptyOpenTypeFeaturesState(
        fontData ? createFontFingerprint(fontData) : null
      )
  )
  const [fontType, setFontType] = useState(
    () => initialSettings.fontType ?? 'static'
  )
  const [outlineType, setOutlineType] = useState(
    () => initialSettings.outlineType ?? 'cubic'
  )
  const [statusDefinitions, setStatusDefinitions] = useState(
    () => fontData?.statusDefinitions ?? []
  )
  const [notes, setNotes] = useState(() => initialSettings.notes ?? '')
  const [supplementalText, setSupplementalText] = useState(
    () => initialSettings.supplementalText ?? ''
  )

  const buildUpdate = () => {
    const nextSettings: FontProjectSettings = {
      fontType,
      outlineType,
      customParameters: parseJsonRecord(customParametersText),
      notes,
      supplementalText,
    }

    return {
      fontInfo: buildFontInfoFromDrafts(
        fontInfo,
        generalDraft,
        openTypeDraft,
        localizedNames
      ),
      unitsPerEm: parseInteger(unitsPerEm),
      axes: {
        axes: toFontAxes(axes, initialAxisDrafts),
        mappings: parseJsonArray<CrossAxisMapping>(mappingsText),
      },
      sources: Object.fromEntries(
        sources.map((source) => [
          source.id,
          {
            ...source,
            location: parseLocation(source.locationText),
          },
        ])
      ),
      exportInstances: exports.map((instance) => ({
        ...instance,
        location: parseLocation(instance.locationText),
      })),
      openTypeFeatures,
      statusDefinitions,
      settings: nextSettings,
    } satisfies Partial<FontData>
  }
  const [initialUpdate] = useState(buildUpdate)

  const [isAskingToDiscard, setIsAskingToDiscard] = useState(false)

  // Another window may have changed the rest since this dialog was opened.
  const listChanges = () =>
    Object.entries(buildUpdate()).filter(
      ([key, value]) =>
        JSON.stringify(value) !==
        JSON.stringify(initialUpdate[key as keyof typeof initialUpdate])
    )

  const apply = async () => {
    const changes = listChanges()
    return (
      changes.length === 0 ||
      (await onSave(Object.fromEntries(changes), renamedAxes))
    )
  }

  const [isSaving, setIsSaving] = useState(false)

  const handleSave = async () => {
    setIsSaving(true)
    if (await apply()) onClose()
    setIsSaving(false)
  }

  const handleClose = () => {
    if (isSaving) return
    if (listChanges().length > 0) setIsAskingToDiscard(true)
    else onClose()
  }

  return (
    <TabbedModal
      open={isOpen}
      size="xl"
      scrollBehavior="inside"
      activeTabIndex={activeTabIndex}
      contentProps={{ h: '90vh' }}
      footer={
        <>
          <Button variant="ghost" onClick={handleClose}>
            {t('projectControl.close')}
          </Button>
          <Button
            onClick={() => void handleSave()}
            disabled={!fontData}
            loading={isSaving}
          >
            {t('projectControl.apply')}
          </Button>
        </>
      }
      layoutGroupId="font-settings-modal-tabs"
      tabs={tabLabels}
      title={
        <>
          {t('projectControl.fontSettings')}
          {projectTitle ? ` · ${projectTitle}` : ''}
        </>
      }
      onActiveTabIndexChange={setActiveTabIndex}
      onClose={handleClose}
      contentGroupProps={{ inert: isSaving }}
    >
      <Tabs.Content value="0" p={0} h="100%" overflow="auto">
        <FontBasicsTab
          axes={axes}
          customParametersText={customParametersText}
          generalDraft={generalDraft}
          mappingsText={mappingsText}
          openTypeDraft={openTypeDraft}
          unitsPerEm={unitsPerEm}
          localizedNames={localizedNames}
          onAxesChange={setAxes}
          onCustomParametersTextChange={setCustomParametersText}
          onGeneralDraftChange={setGeneralDraft}
          onMappingsTextChange={setMappingsText}
          onOpenTypeDraftChange={setOpenTypeDraft}
          onUnitsPerEmChange={setUnitsPerEm}
          onLocalizedNamesChange={setLocalizedNames}
        />
      </Tabs.Content>
      <Tabs.Content value="1" p={0} h="100%" overflow="auto">
        <FontSourcesTab
          axes={axes}
          sources={sources}
          onApply={apply}
          onClose={onClose}
          onSourcesChange={setSources}
        />
      </Tabs.Content>
      <Tabs.Content value="2" p={0} h="100%" overflow="auto">
        <FontExportsTab
          axes={axes}
          sources={sources}
          exports={exports}
          onExportsChange={setExports}
        />
      </Tabs.Content>
      <Tabs.Content value="3" p={0} h="100%" overflow="hidden">
        <FontFeaturesTab
          fontData={fontData}
          openTypeFeatures={openTypeFeatures}
          onOpenTypeFeaturesChange={setOpenTypeFeatures}
        />
      </Tabs.Content>
      <Tabs.Content value="4" p={0} h="100%" overflow="auto">
        <FontOtherTab
          fontType={fontType}
          outlineType={outlineType}
          statusDefinitions={statusDefinitions}
          onFontTypeChange={setFontType}
          onOutlineTypeChange={setOutlineType}
          onStatusDefinitionsChange={setStatusDefinitions}
        />
      </Tabs.Content>
      <Tabs.Content value="5" p={0} h="100%" overflow="auto">
        <FontSupplementalTab
          notes={notes}
          supplementalText={supplementalText}
          onNotesChange={setNotes}
          onSupplementalTextChange={setSupplementalText}
        />
      </Tabs.Content>
      {isAskingToDiscard ? (
        <ConfirmDialog
          title={t('projectControl.discardSettings')}
          cancelLabel={t('projectControl.keepEditing')}
          confirmLabel={t('projectControl.discard')}
          onCancel={() => setIsAskingToDiscard(false)}
          onConfirm={onClose}
        >
          {t('projectControl.discardSettingsBody')}
        </ConfirmDialog>
      ) : null}
    </TabbedModal>
  )
}
