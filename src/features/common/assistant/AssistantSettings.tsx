import {
  Box,
  Button,
  Code,
  Field,
  HStack,
  Link,
  Spinner,
  Stack,
  Text,
} from '@chakra-ui/react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Switch } from '@/components/ui/switch'
import {
  connectAssistant,
  disconnectAssistant,
  findAssistantPrograms,
  isSupportedProgram,
  useAssistantStore,
  type AssistantProgram,
} from '@/features/common/assistant/assistantConnection'
import {
  allowAssistantWriting,
  useAssistantPermission,
} from '@/features/common/assistant/assistantPermission'

const PROGRAM_PATH = '/mcp/kumiko-mcp.mjs'
const SITE = 'https://kumiko.chiaki.ch'

const getSetUpCommand = () =>
  `claude mcp add --scope user kumiko -- node ~/Downloads/kumiko-mcp.mjs${
    location.origin === SITE ? '' : ` --origin ${location.origin}`
  }`

function WritingSwitch() {
  const { t } = useTranslation()
  const canWrite = useAssistantPermission((state) => state.canWrite)
  return (
    <Field.Root>
      <HStack justify="space-between" w="100%">
        <Field.Label fontSize="sm">{t('assistant.allowWriting')}</Field.Label>
        <Switch
          size="sm"
          checked={canWrite}
          onCheckedChange={({ checked }) => allowAssistantWriting(checked)}
        />
      </HStack>
      <Field.HelperText fontSize="xs">
        {t('assistant.allowWritingHint')}
      </Field.HelperText>
    </Field.Root>
  )
}

export function AssistantSettings() {
  const { t } = useTranslation()
  const connection = useAssistantStore()
  const [programs, setPrograms] = useState<AssistantProgram[] | null>(null)
  const [isSearching, setIsSearching] = useState(false)
  const [isCopied, setIsCopied] = useState(false)
  const search = useRef<AbortController | null>(null)

  useEffect(() => () => search.current?.abort(), [])

  const startSearch = async () => {
    const controller = new AbortController()
    search.current = controller
    setPrograms(null)
    setIsSearching(true)
    const found = await findAssistantPrograms(controller.signal)
    if (search.current === controller) {
      setIsSearching(false)
      setPrograms(controller.signal.aborted ? null : found)
    }
  }

  const copyCommand = async () => {
    await navigator.clipboard.writeText(getSetUpCommand())
    setIsCopied(true)
  }

  if (connection.status !== 'off') {
    const { client, folder } = connection.program
    return (
      <Field.Root>
        <Field.Label textStyle="label">{t('assistant.title')}</Field.Label>
        <Text fontSize="sm">
          {connection.status === 'on'
            ? t('assistant.connected', { client, folder })
            : t('assistant.connecting')}
        </Text>
        <WritingSwitch />
        <Text fontSize="xs" color="mutedForeground">
          {t('assistant.privacy')}
        </Text>
        <Button size="sm" variant="outline" onClick={disconnectAssistant}>
          {t('assistant.disconnect')}
        </Button>
      </Field.Root>
    )
  }

  return (
    <Field.Root>
      <Field.Label textStyle="label">{t('assistant.title')}</Field.Label>
      <Stack gap={2} w="100%">
        <Text fontSize="sm">{t('assistant.intro')}</Text>
        <Text fontSize="xs" color="mutedForeground">
          {t('assistant.privacy')}
        </Text>
        <Link
          href={PROGRAM_PATH}
          download
          variant="underline"
          fontSize="sm"
          alignSelf="flex-start"
        >
          {t('assistant.download')}
        </Link>
        <Text fontSize="xs" color="mutedForeground">
          {t('assistant.setUp')}
        </Text>
        <Code
          display="block"
          p={2}
          fontSize="xs"
          whiteSpace="pre-wrap"
          wordBreak="break-word"
        >
          {getSetUpCommand()}
        </Code>
        <HStack>
          <Button size="sm" variant="outline" onClick={copyCommand}>
            {isCopied ? t('assistant.copied') : t('assistant.copy')}
          </Button>
          {isSearching ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => search.current?.abort()}
            >
              {t('assistant.cancel')}
            </Button>
          ) : (
            <Button size="sm" onClick={startSearch}>
              {t('assistant.connect')}
            </Button>
          )}
        </HStack>
        <Box aria-live="polite">
          {isSearching ? (
            <HStack gap={2}>
              <Spinner size="xs" />
              <Text fontSize="xs">{t('assistant.searching')}</Text>
            </HStack>
          ) : null}
          {programs?.length === 0 ? (
            <Text fontSize="xs">{t('assistant.nothingFound')}</Text>
          ) : null}
          {programs?.length ? (
            <Stack gap={2}>
              <Text fontSize="sm">{t('assistant.choose')}</Text>
              {programs.map((program) => (
                <HStack key={program.id} justify="space-between">
                  <Text fontSize="sm" wordBreak="break-word">
                    {program.client} · {program.folder}
                  </Text>
                  {isSupportedProgram(program) ? (
                    <Button
                      size="sm"
                      onClick={() => void connectAssistant(program)}
                    >
                      {t('assistant.allow')}
                    </Button>
                  ) : (
                    <Text fontSize="xs">{t('assistant.outdated')}</Text>
                  )}
                </HStack>
              ))}
            </Stack>
          ) : null}
        </Box>
      </Stack>
    </Field.Root>
  )
}
