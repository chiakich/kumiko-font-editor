import { Badge, HStack, Input, Stack, Text } from '@chakra-ui/react'
import { useTranslation } from 'react-i18next'
import {
  findOpenTypeSourceSectionsForRecord,
  type FeatureRecord,
  type GeneratedFeaSourceMap,
  type OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures'
import type { FontData } from '@/domain'
import { Switch } from '@/components/ui/switch'
import { SourceSectionsDocument } from '@/features/common/openTypeFeatures/components/OpenTypeDocumentPrimitives'
import { FeatureDocument } from '@/features/common/openTypeFeatures/components/OpenTypeRecordDocuments'
import {
  isFeatureTagEnabled,
  setFeatureTagEnabled,
} from '@/features/common/openTypeFeatures/utils/featureEnablement'
import { getFeatureName } from '@/features/common/openTypeFeatures/utils/featureName'
import {
  getStylisticSetName,
  getCharacterVariantLabel,
  isCharacterVariantTag,
  isStylisticSetTag,
  setCharacterVariantLabel,
  setStylisticSetName,
} from '@/features/common/openTypeFeatures/utils/featureParamsEdit'
import { isFeatureOnByDefault } from '@/features/common/openTypeFeatures/utils/shapingPreviewModel'
import { FeatureComparison } from '@/features/featureWorkspace/FeatureComparison'
import {
  SidePanelCard,
  WorkspaceCenter,
  WorkspaceSidePanel,
} from '@/features/featureWorkspace/WorkspaceFrame'

interface FeatureDetailViewProps {
  feature: FeatureRecord
  state: OpenTypeFeaturesState
  fontData: FontData
  generatedFea: { sourceMap: GeneratedFeaSourceMap; text: string }
  onStateChange: (next: OpenTypeFeaturesState) => void
}

function MenuNameField({
  value,
  onCommit,
}: {
  value: string
  onCommit: (next: string) => void
}) {
  const { t } = useTranslation()
  return (
    <Stack gap={1}>
      <Text fontSize="xs" color="mutedForeground">
        {t('featureWorkspace.menuName')}
      </Text>
      <Input
        size="sm"
        key={value}
        defaultValue={value}
        aria-label={t('featureWorkspace.menuName')}
        placeholder={t('featureWorkspace.stylisticSetNamePlaceholder')}
        onBlur={(event) => {
          if (event.target.value.trim() !== value) {
            onCommit(event.target.value)
          }
        }}
      />
    </Stack>
  )
}

export function FeatureDetailView({
  feature,
  state,
  fontData,
  generatedFea,
  onStateChange,
}: FeatureDetailViewProps) {
  const { t } = useTranslation()
  const isExported = isFeatureTagEnabled(state, feature.tag)
  const isOnByDefault =
    isFeatureOnByDefault(feature.tag) ||
    isFeatureOnByDefault(feature.tag, 'ttb')
  const lookupIds = new Set(feature.entries.flatMap((entry) => entry.lookupIds))
  const lookups = state.lookups.filter((lookup) => lookupIds.has(lookup.id))

  return (
    <>
      <WorkspaceCenter
        title={getFeatureName(t, feature.tag)}
        tag={feature.tag}
        hint={t(
          isOnByDefault
            ? 'featureWorkspace.onByDefault'
            : 'featureWorkspace.offByDefault'
        )}
      >
        <FeatureDocument
          feature={feature}
          generatedFea={generatedFea}
          state={state}
          fontData={fontData}
          onStateChange={onStateChange}
        />
      </WorkspaceCenter>

      <WorkspaceSidePanel>
        <SidePanelCard isPrimary title={t('featureWorkspace.comparison')}>
          <FeatureComparison
            fontData={fontData}
            isExported={isExported}
            state={state}
            tag={feature.tag}
          />
        </SidePanelCard>
        <SidePanelCard title={t('featureWorkspace.featureSettings')}>
          <HStack justify="space-between" gap={3}>
            <Text fontSize="sm">{t('featureWorkspace.includeInFont')}</Text>
            <Switch
              size="sm"
              checked={isExported}
              aria-label={t('featureWorkspace.includeInFont')}
              onCheckedChange={(event) =>
                onStateChange(
                  setFeatureTagEnabled(state, feature.tag, event.checked)
                )
              }
            />
          </HStack>
          {!isExported ? (
            <Text fontSize="xs" color="mutedForeground">
              {t('featureWorkspace.includeInFontOff')}
            </Text>
          ) : null}
          {isStylisticSetTag(feature.tag) ? (
            <MenuNameField
              value={getStylisticSetName(state, feature.id)}
              onCommit={(name) =>
                onStateChange(setStylisticSetName(state, feature.id, name))
              }
            />
          ) : null}
          {isCharacterVariantTag(feature.tag) ? (
            <MenuNameField
              value={getCharacterVariantLabel(state, feature.id)}
              onCommit={(name) =>
                onStateChange(setCharacterVariantLabel(state, feature.id, name))
              }
            />
          ) : null}
        </SidePanelCard>
        <Stack as="details" gap={3} p={4} bg="card" borderRadius="sm">
          <Text as="summary" fontSize="sm" fontWeight="900" cursor="pointer">
            {t('featureWorkspace.technicalDetails')}
          </Text>
          <Stack gap={3} pt={3}>
            <Stack gap={1}>
              <Text fontSize="xs" color="mutedForeground">
                {t('featureWorkspace.languageSystems')}
              </Text>
              <HStack gap={1} wrap="wrap">
                {feature.entries.map((entry) => (
                  <Badge key={entry.id} variant="outline" fontFamily="mono">
                    {entry.script}/{entry.language}
                  </Badge>
                ))}
              </HStack>
            </Stack>
            <Stack gap={1}>
              <Text fontSize="xs" color="mutedForeground">
                {t('featureWorkspace.lookupsUsed')}
              </Text>
              {lookups.map((lookup) => (
                <HStack key={lookup.id} gap={2} wrap="wrap">
                  <Text fontSize="xs" fontFamily="mono">
                    {lookup.name}
                  </Text>
                  <Badge size="sm" variant="outline">
                    {lookup.table} · {lookup.lookupType}
                  </Badge>
                </HStack>
              ))}
            </Stack>
            <SourceSectionsDocument
              emptyText={t('projectControl.noSourceSections')}
              sourceSectionRecords={findOpenTypeSourceSectionsForRecord(state, {
                kind: 'feature',
                id: feature.id,
              })}
            />
          </Stack>
        </Stack>
      </WorkspaceSidePanel>
    </>
  )
}
