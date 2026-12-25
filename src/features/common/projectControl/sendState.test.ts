import { expect, it } from 'vitest'
import {
  countUnsentGlyphs,
  getSendState,
  type GitStatus,
} from '@/features/common/projectControl/sendState'

const READY: GitStatus = {
  pendingGlyphCount: 3,
  conflictCount: 0,
  hasSubmitError: false,
  isSubmitting: false,
  isSignedIn: true,
  isComparing: false,
  hasFontChanges: false,
}

it('says what is in the way of sending before it counts the characters', () => {
  const kindOf = (status: Partial<GitStatus>) =>
    getSendState({ ...READY, ...status }).kind
  expect(getSendState(READY)).toMatchObject({ kind: 'pending', count: 3 })
  expect(kindOf({ pendingGlyphCount: 0 })).toBe('clean')
  expect(kindOf({ isSignedIn: false })).toBe('signedOut')
  expect(kindOf({ hasSubmitError: true, isSignedIn: false })).toBe('failed')
  expect(kindOf({ isSubmitting: true, conflictCount: 2 })).toBe('sending')
  expect(getSendState({ ...READY, conflictCount: 2 })).toMatchObject({
    kind: 'conflicts',
    count: 2,
  })
})

it('never says that all is sent before it knows', () => {
  const kindOf = (status: Partial<GitStatus>) =>
    getSendState({ ...READY, pendingGlyphCount: 0, ...status }).kind
  expect(kindOf({ isComparing: true })).toBe('comparing')
  expect(kindOf({ isComparing: true, isSignedIn: false })).toBe('comparing')
  expect(kindOf({ isComparing: true, pendingGlyphCount: 1 })).toBe('pending')
  expect(
    kindOf({ isComparing: true, pendingGlyphCount: 1, isSignedIn: false })
  ).toBe('comparing')
  expect(kindOf({ hasFontChanges: true })).toBe('fontChanges')
})

it('counts glyphs edited after the comparison', () => {
  const receipt = { glyphLines: [{ glyphId: 'A' }] } as Parameters<
    typeof countUnsentGlyphs
  >[0]
  // B was looked at and is as in the repository.
  expect(countUnsentGlyphs(receipt, ['A', 'B'], ['A', 'B'])).toBe(1)
  expect(countUnsentGlyphs(receipt, ['A', 'B'], ['A', 'B', 'C'])).toBe(2)
})
