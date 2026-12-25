import { createStoredFlag } from '@/lib/preferences/storedFlag'

const flag = createStoredFlag('kumiko.app.fitsParts.v1')

// On until it is switched off.
export const getFitsParts = () => flag.getChoice() ?? true
export const setFitsParts = flag.set
export const useFitsParts = () => flag.useChoice() ?? true
