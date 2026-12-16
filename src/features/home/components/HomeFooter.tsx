import { HStack, Link, Stack, Text } from '@chakra-ui/react'
import { Github } from 'iconoir-react'
import { useTranslation } from 'react-i18next'

const REPO_URL = 'https://github.com/chiakich/kumiko-font-editor'

export function HomeFooter() {
  const { t } = useTranslation()

  return (
    <Stack
      as="footer"
      direction={{ base: 'column', md: 'row' }}
      align={{ base: 'flex-start', md: 'center' }}
      justify="space-between"
      gap={3}
      fontSize="sm"
    >
      <Text color="mutedForeground">{t('home.contributionWelcome')}</Text>
      <HStack gap={4} flexWrap="wrap" flexShrink={0}>
        <Link href={REPO_URL} target="_blank" rel="noopener noreferrer">
          <Github width={16} height={16} aria-hidden />
          GitHub
        </Link>
        <Link
          href={`${REPO_URL}/issues`}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('home.reportIssue')}
        </Link>
        <Link
          href={`${REPO_URL}/blob/main/CONTRIBUTING.md`}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('home.contributingGuide')}
        </Link>
      </HStack>
    </Stack>
  )
}
