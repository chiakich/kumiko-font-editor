import { Box, chakra, Collapsible, HStack, Text } from '@chakra-ui/react'
import { NavArrowRight } from 'iconoir-react'
import type { ReactNode } from 'react'
import { SectionFrameContext } from '@/features/common/section/sectionFrame'
import {
  toggleRow,
  useWindowStore,
  type GlyphRow,
  type SelectionRow,
} from '@/features/editor/windows/windowStore'

const TONES = {
  quiet: 'mutedForeground',
  good: 'successText',
  warning: 'warningText',
  danger: 'dangerText',
} as const

export interface RowState {
  text: string
  tone?: keyof typeof TONES
}

export function RowButton({
  label,
  state,
  isOpen,
  ...props
}: {
  label: string
  state?: RowState | null
  isOpen?: boolean
  onClick: () => void
}) {
  const { text, tone = 'quiet' } = state ?? {}
  return (
    <chakra.button
      type="button"
      display="flex"
      alignItems="center"
      gap={1.5}
      flex="1"
      minW={0}
      minH={{ base: 11, lg: 9 }}
      textAlign="left"
      cursor="pointer"
      borderRadius="sm"
      _hover={{ bg: 'muted' }}
      _focusVisible={{ outline: '2px solid', outlineColor: 'ring' }}
      aria-expanded={isOpen}
      {...props}
    >
      <Text as="span" flex="1" fontSize="xs" fontWeight="700">
        {label}
      </Text>
      {text ? (
        <Text
          as="span"
          fontSize="xs"
          fontWeight={tone === 'quiet' ? 400 : 700}
          color={TONES[tone]}
          truncate
        >
          {text}
        </Text>
      ) : null}
      <Box
        asChild
        flexShrink={0}
        color="mutedForeground"
        transform={isOpen ? 'rotate(90deg)' : undefined}
        transition="transform 0.12s"
      >
        <NavArrowRight width={16} height={16} aria-hidden="true" />
      </Box>
    </chakra.button>
  )
}

export function FoldedRow({
  id,
  label,
  state,
  action,
  children,
}: {
  id: GlyphRow | SelectionRow
  label: string
  // What can be told without opening it.
  state?: RowState | null
  action?: ReactNode
  children: ReactNode
}) {
  const isOpen = useWindowStore(({ openRows }) => openRows.includes(id))
  return (
    <Collapsible.Root open={isOpen} data-row={id} lazyMount unmountOnExit>
      <HStack gap={1}>
        <RowButton
          label={label}
          state={state}
          isOpen={isOpen}
          onClick={() => toggleRow(id)}
        />
        {action}
      </HStack>
      <Collapsible.Content>
        <Box pt={1} pb={3}>
          <SectionFrameContext value="bare">{children}</SectionFrameContext>
        </Box>
      </Collapsible.Content>
    </Collapsible.Root>
  )
}
