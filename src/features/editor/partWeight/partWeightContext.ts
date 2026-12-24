import { createContext, useContext } from 'react'
import type {
  PartOffer,
  WeightFields,
} from '@/features/editor/partWeight/usePartWeight'
import type { PartIssue } from '@/features/editor/partWeight/partWeightEdit'
import type { WeightTarget } from '@/lib/components/partWeight/changePartWeight'

export const WeightFieldsContext = createContext<WeightFields | null>(null)

export type ShownOffer =
  | { kind: 'close'; from: PartOffer['from'] }
  | {
      kind: 'change'
      from: PartOffer['from']
      target: WeightTarget
      isThin: boolean
      match: (target: WeightTarget) => PartIssue | null
    }

export const WeightOfferContext = createContext<ShownOffer | null>(null)

export const useWeightOffer = () => {
  const offer = useContext(WeightOfferContext)
  return offer?.kind === 'change' ? offer : null
}
