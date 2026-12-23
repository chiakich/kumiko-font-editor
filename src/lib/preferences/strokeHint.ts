import { createStoredFlag } from '@/lib/preferences/storedFlag'

const flag = createStoredFlag('kumiko.app.hasDrawnStroke.v1')

export const setHasDrawnStroke = flag.set
export const useHasDrawnStroke = flag.useFlag
