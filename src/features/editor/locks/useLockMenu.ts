import { useTranslation } from 'react-i18next'
import type { GlyphData } from '@/domain'
import {
  listSelectedPathIds,
  unlockAll,
  useLockedPathIds,
} from '@/features/editor/locks/contourLocks'
import {
  editOnlySelection,
  lockSelection,
  planIsolation,
  unlockShape,
} from '@/features/editor/locks/lockActions'
import { isPaperLoaded } from '@/lib/paperRuntime'
import { useStore } from '@/store'

export interface LockMenuItem {
  id: string
  label: string
  shortcut?: string
  isDisabled?: boolean
  run: () => void
}

export const useLockMenu = (
  glyph: GlyphData | null,
  isOpen: boolean,
  // The locked contour that was clicked.
  pathId: string | null
): LockMenuItem[] => {
  const { t } = useTranslation()
  const lockedCount = useLockedPathIds(glyph).size
  const selectedNodeIds = useStore((state) => state.selectedNodeIds)
  const selectedSegment = useStore((state) => state.selectedSegment)
  if (!glyph || !isOpen) return []
  const selected = listSelectedPathIds({ selectedNodeIds, selectedSegment })
  const { id } = glyph
  return [
    {
      id: 'editOnly',
      label: t('editor.locks.menuEditOnly'),
      shortcut: 'L',
      isDisabled: !isPaperLoaded() || !planIsolation(glyph, selected),
      run: () => editOnlySelection(id),
    },
    {
      id: 'lock',
      label: t('editor.locks.menuLock'),
      shortcut: '⇧L',
      isDisabled: selected.length === 0,
      run: () => lockSelection(id),
    },
    ...(pathId
      ? [
          {
            id: 'unlock',
            label: t('editor.locks.menuUnlock'),
            run: () => unlockShape(id, pathId),
          },
        ]
      : []),
    ...(lockedCount > 0
      ? [
          {
            id: 'unlockAll',
            label: t('editor.locks.unlockAll'),
            run: () => unlockAll(id),
          },
        ]
      : []),
  ]
}
