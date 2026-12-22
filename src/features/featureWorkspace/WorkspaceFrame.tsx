import { Box, Heading, HStack, Stack, Text } from '@chakra-ui/react'
import { useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { SidePanelElementContext } from '@/features/featureWorkspace/sidePanelElement'

// Lets a view fill the right column while the columns stay mounted.
export function WorkspaceSidePanel({ children }: { children: ReactNode }) {
  const element = useContext(SidePanelElementContext)
  return element ? createPortal(children, element) : null
}

export function SidePanelCard({
  title,
  isPrimary = false,
  children,
}: {
  title: string
  isPrimary?: boolean
  children: ReactNode
}) {
  return (
    <Stack
      as="section"
      aria-label={title}
      gap={3}
      p={4}
      pt={isPrimary ? 5 : 4}
      bg="card"
      borderRadius="sm"
      boxShadow={
        isPrimary ? 'inset 0 6px 0 rgba(247, 235, 64, 0.9)' : undefined
      }
    >
      <Text fontSize="sm" fontWeight="900">
        {title}
      </Text>
      {children}
    </Stack>
  )
}

export function WorkspaceCenter({
  title,
  tag,
  hint,
  actions,
  isScrollable = true,
  children,
}: {
  title: string
  tag?: string
  hint?: ReactNode
  actions?: ReactNode
  isScrollable?: boolean
  children: ReactNode
}) {
  return (
    <Stack
      h="100%"
      minH={0}
      p={{ base: 3, lg: 5 }}
      gap={{ base: 3, lg: 5 }}
      overflow={isScrollable ? 'auto' : 'hidden'}
      bg="background"
      backgroundImage="var(--field-plus-pattern)"
      backgroundSize="26px 26px"
      backgroundRepeat="repeat"
    >
      <HStack
        justify="space-between"
        align="flex-start"
        gap={3}
        flexShrink={0}
        wrap={{ base: 'wrap', lg: 'nowrap' }}
      >
        <Box minW={0}>
          <HStack gap={3} align="baseline" wrap="wrap">
            <Heading
              color="foreground"
              fontSize={{ base: '26px', lg: '40px' }}
              lineHeight="1"
              letterSpacing="0"
            >
              {title}
            </Heading>
            {tag ? (
              <Text fontFamily="mono" fontSize="lg" color="mutedForeground">
                {tag}
              </Text>
            ) : null}
          </HStack>
          {hint ? (
            <Text fontSize="sm" color="mutedForeground" mt={2}>
              {hint}
            </Text>
          ) : null}
        </Box>
        {actions ? (
          <HStack gap={2} flexShrink={0} wrap="wrap">
            {actions}
          </HStack>
        ) : null}
      </HStack>
      {children}
    </Stack>
  )
}
