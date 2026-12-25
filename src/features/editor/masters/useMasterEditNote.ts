import { useEffect } from 'react'
import type { toaster } from '@/components/ui/toaster'
import i18n from '@/i18n'
import { listLayerNames } from '@/features/editor/masters/masterMessages'
import { useStore } from '@/store'
import { listRevertible } from '@/store/masterEdits'
import type { GlobalState, MasterEdit } from '@/store/types'

// A toast on its way out cannot be shown again, so each note has a new id.
let noteId = ''
let count = 0
let isUp = false
let duration = 4000

// What was last said about masters that did not follow, not to repeat it with
// each point.
let knownMissed = ''

const keyOf = ({ glyphId, openLayerId }: MasterEdit, ids: string[]) =>
  ids.length > 0
    ? [glyphId, openLayerId, ...[...new Set(ids)].toSorted()].join()
    : ''

const describe = ({ fontData, masterEdit }: GlobalState) => {
  const { glyphId, layers, missedIds } = masterEdit!
  const glyph = fontData?.glyphs[glyphId]
  const say = (key: 'followed' | 'missed', ids: string[]) =>
    ids.length > 0
      ? [
          i18n.t(`masters.${key}`, {
            names: listLayerNames(i18n.t, glyph, ids),
          }),
        ]
      : []
  return [
    ...say(
      'followed',
      layers.flatMap(({ id }) => (missedIds.includes(id) ? [] : [id]))
    ),
    ...say('missed', missedIds),
  ].join(i18n.t('masters.comma'))
}

const showNote = (source: typeof toaster, state: GlobalState) => {
  const edit = state.masterEdit!
  const { layers, missedIds } = edit
  const missed = keyOf(edit, missedIds)
  if (layers.length === 0 && (!missed || missed === knownMissed)) return
  knownMissed = missed
  // Only another duration starts the time of a visible toast anew.
  duration = duration === 4000 ? 4001 : 4000
  if (!isUp) {
    count += 1
    noteId = `master-edit-${count}`
  }
  const id = noteId
  const toast = {
    title: describe(state),
    type: 'info' as const,
    duration,
    action:
      layers.length > 0
        ? {
            label: i18n.t('masters.onlyHere'),
            onClick: () => {
              // They will not follow from now on, as was asked for.
              knownMissed = keyOf(edit, [
                ...missedIds,
                ...layers.map(({ id }) => id),
              ])
              useStore.getState().revertOtherMasters()
            },
          }
        : undefined,
    onStatusChange: ({ status }: { status: string }) => {
      if (status !== 'visible' && id === noteId) {
        useStore.getState().forgetMasterEdit()
      }
    },
  }
  // One toast for all, as points come one after the other.
  if (isUp) {
    source.update(id, toast)
  } else {
    source.create({ ...toast, id })
    isUp = true
  }
}

const dropNote = (source: typeof toaster) => {
  if (isUp) source.dismiss(noteId)
  isUp = false
}

const isElsewhere = (state: GlobalState, previous: GlobalState) =>
  state.selectedGlyphId !== previous.selectedGlyphId ||
  state.selectedLayerId !== previous.selectedLayerId ||
  state.activeMasterId !== previous.activeMasterId ||
  state.editLocation !== previous.editLocation

// Tells of changes to masters that are not on the screen.
export const useMasterEditNote = (source: typeof toaster) =>
  useEffect(() => {
    const unsubscribe = useStore.subscribe((state, previous) => {
      const { masterEdit } = state
      if (!masterEdit) {
        dropNote(source)
      } else if (masterEdit !== previous.masterEdit) {
        if (!masterEdit.isCarried) showNote(source, state)
      } else if (
        isElsewhere(state, previous) ||
        // Not after an undo.
        (state.fontData !== previous.fontData &&
          masterEdit.layers.length > 0 &&
          listRevertible(state).length === 0)
      ) {
        state.forgetMasterEdit()
      }
    })
    return () => {
      unsubscribe()
      // Its toaster may go as well, and would show it when it is back.
      if (noteId) source.remove(noteId)
      noteId = ''
      isUp = false
      useStore.getState().forgetMasterEdit()
    }
  }, [source])
