import { Box } from '@chakra-ui/react'
import type { ReactNode } from 'react'
import { SectionFrameContext } from '@/features/common/section/sectionFrame'

// A line between two sections, and none next to one that shows nothing.
export function SectionList({ children }: { children: ReactNode }) {
  return (
    <SectionFrameContext value="plain">
      <Box
        css={{
          '& > * + *': {
            marginTop: 3,
            paddingTop: 3,
            borderTopWidth: '1px',
            borderColor: 'muted',
          },
          '& > [data-row]': { paddingBlock: 0 },
          '& > * + [data-row]': { marginTop: 3, paddingTop: 1 },
          '& > [data-row] + [data-row]': { marginTop: 0, paddingTop: 0 },
        }}
      >
        {children}
      </Box>
    </SectionFrameContext>
  )
}
