import {
  Button,
  Grid,
  GridItem,
  HStack,
  useBreakpointValue,
} from '@chakra-ui/react'
import type { ComponentType, ReactNode, SVGProps } from 'react'
import type { WorkspacePane } from '@/features/common/workspaceLayout/workspacePane'

interface PaneContent {
  content: ReactNode
  icon: ComponentType<SVGProps<SVGSVGElement>>
  label: string
}

interface WorkspaceLayoutProps {
  activePane: WorkspacePane
  bg: string
  center: PaneContent
  left: PaneContent
  leftWidth: string
  navigationLabel: string
  right: PaneContent
  onActivePaneChange: (pane: WorkspacePane) => void
}

// Three columns on wide screens; on narrow ones the side panes cover the
// center, which stays mounted and keeps its size.
export function WorkspaceLayout({
  activePane,
  bg,
  center,
  left,
  leftWidth,
  navigationLabel,
  right,
  onActivePaneChange,
}: WorkspaceLayoutProps) {
  const panes = { left, center, right }
  const isNarrow =
    useBreakpointValue({ base: true, lg: false }, { ssr: false }) ?? false
  const sideDisplay = (pane: WorkspacePane) => ({
    base: activePane === pane ? 'block' : 'none',
    lg: 'block',
  })

  return (
    <Grid
      templateColumns={{
        base: 'minmax(0, 1fr)',
        lg: `${leftWidth} minmax(0, 1fr) 320px`,
      }}
      templateRows={{ base: 'minmax(0, 1fr) auto', lg: 'minmax(0, 1fr)' }}
      templateAreas={{
        base: `"stage" "tabs"`,
        lg: `"left center right"`,
      }}
      h="100dvh"
      w="100%"
      overflow="hidden"
      bg={bg}
    >
      <GridItem
        area={{ base: 'stage', lg: 'center' }}
        inert={isNarrow && activePane !== 'center'}
        minW={0}
        minH={0}
      >
        {center.content}
      </GridItem>
      <GridItem
        area={{ base: 'stage', lg: 'left' }}
        display={sideDisplay('left')}
        minW={0}
        minH={0}
        zIndex={{ base: 3, lg: 'auto' }}
      >
        {left.content}
      </GridItem>
      <GridItem
        area={{ base: 'stage', lg: 'right' }}
        display={sideDisplay('right')}
        minW={0}
        minH={0}
        zIndex={{ base: 3, lg: 'auto' }}
      >
        {right.content}
      </GridItem>
      <HStack
        as="nav"
        aria-label={navigationLabel}
        gridArea="tabs"
        display={{ base: 'flex', lg: 'none' }}
        gap={1}
        px={2}
        pt={1}
        pb={1}
        bg="card"
        borderTopWidth="1px"
        borderColor="border"
      >
        {(['left', 'center', 'right'] as const).map((pane) => {
          const { icon: Icon, label } = panes[pane]
          const isActive = activePane === pane
          return (
            <Button
              key={pane}
              flex={1}
              h="48px"
              minW={0}
              flexDirection="column"
              gap={0.5}
              fontSize="11px"
              fontWeight="800"
              variant={isActive ? 'solid' : 'ghost'}
              aria-pressed={isActive}
              onClick={() => onActivePaneChange(pane)}
            >
              <Icon width={20} height={20} aria-hidden="true" />
              {label}
            </Button>
          )
        })}
      </HStack>
    </Grid>
  )
}
