import { expect, it } from 'vitest'
import {
  getSendState,
  type GitStatus,
} from '@/features/common/projectControl/sendState'

const READY: GitStatus = {
  pendingChangeCount: 3,
  conflictCount: 0,
  hasSubmitError: false,
  isSubmitting: false,
  isSignedIn: true,
}

it('says what is in the way of sending before it counts the characters', () => {
  const kindOf = (status: Partial<GitStatus>) =>
    getSendState({ ...READY, ...status }).kind
  expect(getSendState(READY)).toMatchObject({ kind: 'pending', count: 3 })
  expect(kindOf({ pendingChangeCount: 0 })).toBe('clean')
  expect(kindOf({ isSignedIn: false })).toBe('signedOut')
  expect(kindOf({ hasSubmitError: true, isSignedIn: false })).toBe('failed')
  expect(kindOf({ isSubmitting: true, conflictCount: 2 })).toBe('sending')
  expect(getSendState({ ...READY, conflictCount: 2 })).toMatchObject({
    kind: 'conflicts',
    count: 2,
  })
})
