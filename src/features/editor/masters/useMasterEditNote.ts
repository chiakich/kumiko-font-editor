import { useEffect } from 'react'
import type { toaster } from '@/components/ui/toaster'
import i18n from '@/i18n'
import { listLayerNames } from '@/features/editor/masters/masterMessages'
import { useStore } from '@/store'
import type { GlobalState } from '@/store/types'

const TOAST_ID = 'master-edit'
let duration = 4000

// Not after an undo.
const canRevert = ({ fontData, masterEdit }: GlobalState) =>
  masterEdit?.layers.some(
    ({ id, after }) =>
      fontData?.glyphs[masterEdit.glyphId]?.layers?.[id]?.paths === after
  )

const showNote = (
  source: typeof toaster,
  { fontData, masterEdit }: GlobalState
) => {
  if (!masterEdit) {
    source.dismiss(TOAST_ID)
    return
  }
  const { glyphId, layers } = masterEdit
  // Only another duration starts the time of a visible toast anew.
  duration = duration === 4000 ? 4001 : 4000
  const toast = {
    title: i18n.t('masters.followed', {
      names: listLayerNames(
        i18n.t,
        fontData?.glyphs[glyphId],
        layers.map(({ id }) => id)
      ),
    }),
    type: 'info' as const,
    duration,
    action: {
      label: i18n.t('masters.onlyHere'),
      onClick: () => useStore.getState().revertOtherMasters(),
    },
  }
  // One toast for all, as points come one after the other.
  if (source.isVisible(TOAST_ID)) {
    source.update(TOAST_ID, toast)
  } else {
    source.create({ id: TOAST_ID, ...toast })
  }
}

// Tells of changes to masters that are not on the screen.
export const useMasterEditNote = (source: typeof toaster) =>
  useEffect(() => {
    const unsubscribe = useStore.subscribe((state, previous) => {
      if (state.masterEdit !== previous.masterEdit) {
        showNote(source, state)
      } else if (
        state.masterEdit &&
        state.fontData !== previous.fontData &&
        !canRevert(state)
      ) {
        source.dismiss(TOAST_ID)
      }
    })
    return () => {
      unsubscribe()
      source.dismiss(TOAST_ID)
    }
  }, [source])
