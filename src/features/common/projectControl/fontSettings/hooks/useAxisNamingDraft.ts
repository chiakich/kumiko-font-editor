import { useState } from 'react'
import {
  listAxisNames,
  listRenamedAxes,
  updateAxisNames,
  type AxisDraft,
} from '@/features/common/projectControl/fontSettings/utils/model'
import type { RenamedAxes } from '@/font/renameAxes'

// A draft that names axes: it follows them when they are renamed, however often
// it is edited in between.
export const useAxisNamingDraft = <T>(
  makeInitial: () => T,
  axes: AxisDraft[],
  rename: (value: T, renamed: RenamedAxes) => T
) => {
  const [draft, setDraft] = useState(() => ({
    value: makeInitial(),
    names: listAxisNames(axes),
  }))
  const value = rename(draft.value, listRenamedAxes(draft.names, axes))
  const setValue = (next: T) =>
    setDraft({ value: next, names: updateAxisNames(draft.names, axes) })
  return [value, setValue] as const
}
