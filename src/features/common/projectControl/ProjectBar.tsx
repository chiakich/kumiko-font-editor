import {
  Box,
  Button,
  HStack,
  IconButton,
  Menu,
  Portal,
  Separator,
  Spinner,
  Text,
  useDisclosure,
} from '@chakra-ui/react'
import {
  Download,
  FontQuestion,
  GitBranch,
  MoreHoriz,
  NavArrowDown,
  PageSearch,
  SendDiagonal,
  Settings,
  TextSquare,
  WarningTriangle,
} from 'iconoir-react'
import { useId, useState, type ComponentType, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip } from '@/components/ui/tooltip'
import { CAPSULE } from '@/features/common/capsule'
import { useAssistantStore } from '@/features/common/assistant/assistantConnection'
import { ExportErrorModal } from '@/features/common/fontExport/ExportErrorModal'
import { ExportFontModal } from '@/features/common/fontExport/ExportFontModal'
import { useFontExport } from '@/features/common/fontExport/useFontExport'
import { GitHubCommitModal } from '@/features/common/glyphInspector/components/GitHubCommitModal'
import { AppSettingsModal } from '@/features/common/projectControl/AppSettingsModal'
import { saveFontSettings } from '@/features/common/projectControl/fontSettings/utils/saveFontSettings'
import { FontSettingsModal } from '@/features/common/projectControl/FontSettingsModal'
import { ProjectVersionPopover } from '@/features/common/projectControl/ProjectVersionPopover'
import { getActiveVersion } from '@/features/common/projectControl/projectVersions'
import { SaveStatus } from '@/features/common/projectControl/SaveStatus'
import { getSendState } from '@/features/common/projectControl/sendState'
import { FontQualityCheckModal } from '@/features/common/qualityCheck/QualityCheckModal'
import { useProjectBarModel } from '@/features/common/projectControl/useProjectBarModel'
import { useStore } from '@/store'

const SEND_COLORS = {
  sending: 'mutedForeground',
  conflicts: 'warningText',
  failed: 'dangerText',
  comparing: 'mutedForeground',
  signedOut: 'mutedForeground',
  pending: 'foreground',
  fontChanges: 'foreground',
  clean: 'mutedForeground',
} as const

function MenuRow({
  value,
  icon: Icon,
  label,
  state,
  isDisabled,
  onSelect,
}: {
  value: string
  icon: ComponentType<{ width: number; height: number }>
  label: string
  state?: ReactNode
  isDisabled?: boolean
  onSelect: () => void
}) {
  return (
    <Menu.Item
      value={value}
      disabled={isDisabled}
      gap={2.5}
      minH={{ base: 11, lg: 9 }}
      onSelect={onSelect}
    >
      <Icon width={18} height={18} aria-hidden="true" />
      <Text flex="1" whiteSpace="nowrap">
        {label}
      </Text>
      {state ? (
        <Text
          fontSize="xs"
          color="mutedForeground"
          maxW="140px"
          truncate
          dir="auto"
        >
          {state}
        </Text>
      ) : null}
    </Menu.Item>
  )
}

export function ProjectBar({
  isCompact = false,
}: {
  // A phone has room for the menu only, which then holds all of it.
  isCompact?: boolean
}) {
  const { t } = useTranslation()
  const triggerId = useId()
  const exportModal = useDisclosure()
  const fontSettingsModal = useDisclosure()
  const appSettingsModal = useDisclosure()
  const versions = useDisclosure()
  const quality = useDisclosure()
  const [qualityScope, setQualityScope] = useState<'font' | 'changed'>('font')
  const openQuality = (scope: typeof qualityScope) => {
    setQualityScope(scope)
    quality.onOpen()
  }
  const fontExport = useFontExport({ isModalOpen: exportModal.open })
  const hasSaveError = useStore((state) => state.persistenceStatus === 'error')
  const setWorkspaceView = useStore((state) => state.setWorkspaceView)
  const isAssistantConnected = useAssistantStore(
    ({ status }) => status === 'on'
  )
  const {
    fontData,
    projectTitle,
    gitHubCommitFlow,
    commitQualityReport,
    commitQualityProgress,
    hasGitHubSource,
  } = useProjectBarModel()
  const { versionMenuProps } = gitHubCommitFlow
  const send = getSendState({
    ...gitHubCommitFlow,
    isSignedIn: Boolean(gitHubCommitFlow.modalProps.githubViewer),
  })
  const sendLabel = t(send.textKey, { count: send.count })
  const openSendModal = () => void gitHubCommitFlow.openGitHubModal()
  const needsAttention =
    hasSaveError || send.kind === 'conflicts' || send.kind === 'failed'

  return (
    <>
      <HStack
        gap={0.5}
        minW={0}
        maxW="100%"
        alignSelf="flex-end"
        {...(isCompact ? {} : CAPSULE)}
      >
        {isCompact ? null : (
          <>
            <SaveStatus />
            {hasGitHubSource ? (
              <>
                <Separator
                  orientation="vertical"
                  h={5}
                  borderColor="controlBorder"
                />
                <Tooltip content={t('gitFlow.title')}>
                  <Button
                    size="sm"
                    h={8}
                    px={2}
                    gap={1}
                    minW={0}
                    variant="ghost"
                    fontSize="xs"
                    color={SEND_COLORS[send.kind]}
                    onClick={openSendModal}
                  >
                    {send.kind === 'sending' || send.kind === 'comparing' ? (
                      <Spinner size="xs" borderWidth="1.5px" />
                    ) : send.kind === 'conflicts' || send.kind === 'failed' ? (
                      <WarningTriangle
                        width={14}
                        height={14}
                        aria-hidden="true"
                      />
                    ) : (
                      <SendDiagonal width={14} height={14} aria-hidden="true" />
                    )}
                    <Box as="span" truncate>
                      {sendLabel}
                    </Box>
                  </Button>
                </Tooltip>
              </>
            ) : null}
            <Separator
              orientation="vertical"
              h={5}
              borderColor="controlBorder"
            />
          </>
        )}
        <Menu.Root
          ids={{ trigger: triggerId }}
          positioning={{ placement: 'bottom-end' }}
        >
          <Menu.Trigger asChild>
            {isCompact ? (
              <IconButton
                boxSize={11}
                variant="ghost"
                position="relative"
                aria-label={t('projectBar.menu')}
                title={t('projectBar.menu')}
              >
                <MoreHoriz width={22} height={22} aria-hidden="true" />
                {needsAttention ? (
                  <Box
                    className="corner-round"
                    position="absolute"
                    top="8px"
                    right="8px"
                    boxSize="8px"
                    borderRadius="full"
                    bg="destructive"
                    aria-hidden="true"
                  />
                ) : null}
              </IconButton>
            ) : (
              <Button
                size="sm"
                h={8}
                px={2}
                gap={1}
                variant="ghost"
                fontSize="xs"
                flexShrink={0}
                loading={versionMenuProps.isSwitching}
              >
                {t('projectBar.title')}
                <NavArrowDown width={14} height={14} aria-hidden="true" />
              </Button>
            )}
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner>
              <Menu.Content minW="250px" aria-label={t('projectBar.menu')}>
                {isCompact ? (
                  <>
                    <HStack px={1} minH={11}>
                      <SaveStatus />
                    </HStack>
                    {hasGitHubSource ? (
                      <MenuRow
                        value="send"
                        icon={SendDiagonal}
                        label={sendLabel}
                        onSelect={openSendModal}
                      />
                    ) : null}
                    <Menu.Separator borderColor="controlBorder" />
                  </>
                ) : null}
                <MenuRow
                  value="export"
                  icon={Download}
                  label={t('projectBar.export')}
                  isDisabled={fontExport.isExporting}
                  onSelect={exportModal.onOpen}
                />
                {hasGitHubSource ? (
                  <MenuRow
                    value="version"
                    icon={GitBranch}
                    label={t('projectBar.version')}
                    state={getActiveVersion(versionMenuProps)}
                    onSelect={versions.onOpen}
                  />
                ) : null}
                <MenuRow
                  value="quality"
                  icon={PageSearch}
                  label={t('projectBar.quality')}
                  onSelect={() => openQuality('font')}
                />
                <Menu.Separator borderColor="controlBorder" />
                <MenuRow
                  value="features"
                  icon={TextSquare}
                  label={t('projectBar.features')}
                  onSelect={() => setWorkspaceView('features')}
                />
                <MenuRow
                  value="font-info"
                  icon={FontQuestion}
                  label={t('projectBar.fontInfo')}
                  onSelect={fontSettingsModal.onOpen}
                />
                <Menu.Separator borderColor="controlBorder" />
                <MenuRow
                  value="settings"
                  icon={Settings}
                  label={t('projectBar.settings')}
                  state={
                    isAssistantConnected
                      ? t('projectBar.settingsAssistant')
                      : undefined
                  }
                  onSelect={appSettingsModal.onOpen}
                />
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>
      </HStack>
      {hasGitHubSource ? (
        <ProjectVersionPopover
          {...versionMenuProps}
          triggerId={triggerId}
          isOpen={versions.open}
          onOpenChange={versions.setOpen}
        />
      ) : null}
      <AppSettingsModal
        isOpen={appSettingsModal.open}
        onClose={appSettingsModal.onClose}
      />
      <ExportFontModal
        isOpen={exportModal.open}
        canExport={fontExport.canExport}
        isExporting={fontExport.isExporting}
        loadingText={fontExport.loadingText}
        openTypeWarnings={fontExport.openTypeExportWarnings}
        glyphsWarnings={fontExport.glyphsExportWarnings}
        exportInstances={fontExport.exportInstances}
        canExportVariableFont={fontExport.canExportVariableFont}
        sourceFormat={fontExport.sourceFormat}
        onClose={exportModal.onClose}
        onExport={(format, options) =>
          void fontExport.exportFont(format, options)
        }
      />
      <ExportErrorModal
        report={fontExport.exportErrorReport}
        onClose={fontExport.closeExportErrorReport}
        onRetryWithoutFeatures={fontExport.retryExportWithoutFeatures}
      />
      {fontSettingsModal.open ? (
        <FontSettingsModal
          fontData={fontData}
          isOpen={fontSettingsModal.open}
          projectTitle={projectTitle}
          onClose={fontSettingsModal.onClose}
          onSave={saveFontSettings}
        />
      ) : null}
      <GitHubCommitModal
        {...gitHubCommitFlow.modalProps}
        qualitySummary={commitQualityReport.summary}
        qualityProgress={commitQualityProgress}
        onOpenQualityCheck={() => openQuality('changed')}
      />
      <FontQualityCheckModal
        key={qualityScope}
        isOpen={quality.open}
        onClose={quality.onClose}
        onGoToGlyph={gitHubCommitFlow.modalProps.onClose}
        initialScope={qualityScope}
      />
    </>
  )
}
