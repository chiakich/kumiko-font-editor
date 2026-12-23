import { createStoredFlag } from '@/lib/preferences/storedFlag'

const flag = createStoredFlag('kumiko.app.keepsStrokeWeight.v1')

export const getKeepsStrokeWeight = flag.get
export const setKeepsStrokeWeight = flag.set
export const useKeepsStrokeWeight = flag.useFlag
