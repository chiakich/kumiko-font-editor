import { createToaster, useBreakpointValue } from '@chakra-ui/react'
import { Toaster, toaster } from '@/components/ui/toaster'
import { NOTE_OFFSET } from '@/features/editor/masters/noteOffset'
import { useMasterEditNote } from '@/features/editor/masters/useMasterEditNote'

// Other toasts lie over the tabs of a phone, but this one has a button and
// comes while someone draws, so it goes above the toolbar.
const phoneToaster = createToaster({
  placement: 'bottom',
  pauseOnPageIdle: true,
  offsets: {
    left: '1rem',
    right: '1rem',
    top: '1rem',
    bottom: `var(${NOTE_OFFSET}, calc(env(safe-area-inset-bottom, 0px) + 8.5rem))`,
  },
})

export function MasterEditNote() {
  const hasTabs =
    useBreakpointValue({ base: true, lg: false }, { ssr: false }) ?? false
  useMasterEditNote(hasTabs ? phoneToaster : toaster)

  return (
    <Toaster
      toaster={phoneToaster}
      css={{
        '& [data-part=root]': { alignItems: 'center' },
        '& [data-part=action-trigger]': { minH: '11' },
      }}
    />
  )
}
