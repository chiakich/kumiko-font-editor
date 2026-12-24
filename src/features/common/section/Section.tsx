import { Box, Heading, HStack, type BoxProps } from '@chakra-ui/react'
import { useContext, type ReactNode, type Ref } from 'react'
import { SectionFrameContext } from '@/features/common/section/sectionFrame'

interface SectionProps extends Omit<BoxProps, 'title'> {
  title?: ReactNode
  // At the end of the heading.
  aside?: ReactNode
  ref?: Ref<HTMLDivElement>
}

export function Section({ title, aside, children, ...props }: SectionProps) {
  const frame = useContext(SectionFrameContext)
  const isCard = frame === 'card'
  const heading = frame === 'bare' ? null : title
  return (
    <Box
      {...(isCard ? { p: 4, bg: 'card', borderRadius: 'sm' } : {})}
      {...props}
    >
      {heading || aside ? (
        <HStack
          justify={heading ? 'space-between' : 'flex-end'}
          gap={2}
          minH={6}
          mb={isCard ? 3 : 2}
        >
          {heading ? (
            <Heading
              size={isCard ? 'sm' : undefined}
              fontSize={isCard ? undefined : 'xs'}
              lineHeight={isCard ? undefined : 1.3}
              color="foreground"
            >
              {heading}
            </Heading>
          ) : null}
          {aside}
        </HStack>
      ) : null}
      {children}
    </Box>
  )
}
