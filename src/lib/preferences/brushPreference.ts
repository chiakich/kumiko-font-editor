import { createStoredFlag } from '@/lib/preferences/storedFlag'

const even = createStoredFlag('kumiko.app.brushIsEven.v1')

export const getIsBrushEven = even.get
export const setIsBrushEven = even.set
export const useIsBrushEven = even.useFlag

const flat = createStoredFlag('kumiko.app.brushIsFlat.v1')

export const getIsBrushFlat = flat.get
export const setIsBrushFlat = flat.set
export const useIsBrushFlat = flat.useFlag
