import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useUnfinished } from '@/features/common/unfinished/unfinishedStore'
import { useStore } from '@/store'

// Git knows glyphs by their names.
export const useUnfinishedByName = () => {
  const unfinished = useUnfinished()
  const names = useStore(
    useShallow((state) =>
      [...unfinished.keys()].map((id) => state.fontData?.glyphs[id]?.name)
    )
  )
  return useMemo(() => {
    const lacks = [...unfinished.values()]
    return new Map(names.map((name, index) => [name, lacks[index]!]))
  }, [names, unfinished])
}
