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
  unlockShape,
} from '@/features/editor/locks/lockActions'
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
  // The locked contour that was clicked.
  pathId: string | null
): LockMenuItem[] => {
  const { t } = useTranslation()
  const lockedCount = useLockedPathIds(glyph).size
  const hasSelection = useStore(
    (state) => listSelectedPathIds(state).length > 0
  )
  if (!glyph) return []
  const { id } = glyph
  return [
    {
      id: 'editOnly',
      label: t('editor.locks.menuEditOnly'),
      shortcut: 'L',
      isDisabled: !hasSelection,
      run: () => editOnlySelection(id),
    },
    {
      id: 'lock',
      label: t('editor.locks.menuLock'),
      shortcut: '⇧L',
      isDisabled: !hasSelection,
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
