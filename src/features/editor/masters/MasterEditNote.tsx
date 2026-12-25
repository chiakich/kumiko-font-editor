import { createToaster, useBreakpointValue } from '@chakra-ui/react'
import { useEffect } from 'react'
import { Toaster, toaster } from '@/components/ui/toaster'
import { setHistoryView } from '@/features/common/stepHistory'
import { NOTE_OFFSET } from '@/features/editor/masters/noteOffset'
import { useMasterEditNote } from '@/features/editor/masters/useMasterEditNote'
import { announceOpening } from '@/features/editor/windows/windowStore'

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
  const source = hasTabs ? phoneToaster : toaster
  useMasterEditNote(source)
  useEffect(
    () => setHistoryView({ toaster: source, onOpenGlyph: announceOpening }),
    [source]
  )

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
