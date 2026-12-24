// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

import {
  listDismissedGlyphIds,
  restoreDismissed,
} from '@/features/common/qualityCheck/hooks/useQualityDismissals'
import {
  GlyphInsightContext,
  idleGlyphInsight,
} from '@/features/editor/insight/glyphInsight'
import { ChecksRow } from '@/features/editor/windows/ChecksRow'
import { toggleRow } from '@/features/editor/windows/windowStore'
import {
  loadKumikoUiValue,
  saveKumikoUiValue,
} from '@/lib/project/kumikoProjectPersistence'
import {
  dismissReasons,
  withoutDismissed,
} from '@/lib/qualityCheck/qualityDismissals'
import type {
  RadarGlyphEvaluation,
  RadarReason,
} from '@/lib/qualityCheck/qualityRadar'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const reason = (key: string, zScore: number): RadarReason => ({
  key,
  label: key,
  dimension: key.startsWith('ink') ? 'ink' : 'balance',
  format: 'percent',
  basis: 'peers',
  value: 0.5,
  median: 0.4,
  p10: 0.3,
  p90: 0.45,
  zScore,
})
const evaluation = (...reasons: RadarReason[]): RadarGlyphEvaluation => ({
  glyphId: 'one',
  glyphName: 'one',
  character: '一',
  score: 25,
  reasons,
})

it('hides what was dismissed until it gets clearly worse', () => {
  const marks = dismissReasons(evaluation(reason('ink:toFace', -5)))
  const rest = (...reasons: RadarReason[]) => {
    const result = withoutDismissed(evaluation(...reasons), marks)
    return [result.score, result.reasons.map(({ key }) => key)]
  }
  expect(rest(reason('ink:toFace', -5.8))).toEqual([0, []])
  expect(rest(reason('ink:toFace', -7))).toEqual([25, ['ink:toFace']])
  expect(rest(reason('ink:toFace', 4))).toEqual([25, ['ink:toFace']])
  expect(rest(reason('ink:toFace', -5), reason('mass:x', 4))).toEqual([
    4,
    ['mass:x'],
  ])
})

it('shows a part again that drifts on after it was dismissed', () => {
  const drift = (value: number, median: number): RadarReason => ({
    ...reason('part-gap:x', 7),
    basis: 'baseline',
    value,
    median,
    p90: median + 0.004,
  })
  const marks = dismissReasons(evaluation(drift(0.03, 0)))
  const isShown = (item: RadarReason) =>
    withoutDismissed(evaluation(item), marks).reasons.length > 0
  expect(isShown(drift(0.032, 0))).toBe(false)
  expect(isShown(drift(0.02, 0))).toBe(false)
  expect(isShown(drift(0.045, 0.03))).toBe(true)
  expect(isShown({ ...reason('part-gap:x', 4), value: 0.03 })).toBe(true)
})

const renderCard = (score = 25) =>
  renderWithProviders(
    <GlyphInsightContext.Provider
      value={{
        ...idleGlyphInsight,
        status: 'ready',
        sampleCount: 500,
        evaluation: { ...evaluation(reason('ink:toFace', -5)), score },
      }}
    >
      <ChecksRow />
    </GlyphInsightContext.Provider>
  )

beforeEach(() => toggleRow('checks', true))

it('remembers a dismissal for the project and can take it back', async () => {
  const user = userEvent.setup()
  const stored = (projectId: string) =>
    loadKumikoUiValue(projectId, 'qualityDismissals')
  act(() => useStore.setState({ projectId: 'p1' }))
  renderCard()
  expect(screen.getByText('1 項建議')).toBeInTheDocument()
  await waitFor(async () => {
    await user.click(screen.getByRole('button', { name: '這不是問題' }))
    expect(screen.getByText('沒有問題')).toBeInTheDocument()
  })
  await waitFor(async () =>
    expect(await stored('p1')).toEqual({ one: { 'ink:toFace': -5 } })
  )

  act(() => useStore.setState({ projectId: 'p2' }))
  expect(await screen.findByText('1 項建議')).toBeInTheDocument()
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  act(() => useStore.setState({ projectId: 'p1' }))
  expect(await screen.findByText('沒有問題')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: '還原' }))
  expect(screen.getByText('1 項建議')).toBeInTheDocument()
  await waitFor(async () => expect(await stored('p1')).toEqual({}))
  expect(await stored('p2')).toBeNull()
})

it('keeps what another tab dismissed and stays within the open project', async () => {
  const user = userEvent.setup()
  const stored = (projectId: string) =>
    loadKumikoUiValue(projectId, 'qualityDismissals')
  act(() => useStore.setState({ projectId: 'p3' }))
  renderCard()
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  await saveKumikoUiValue('p3', 'qualityDismissals', { two: { x: 3 } })
  await user.click(screen.getByRole('button', { name: '這不是問題' }))
  await waitFor(async () =>
    expect(await stored('p3')).toEqual({
      one: { 'ink:toFace': -5 },
      two: { x: 3 },
    })
  )

  act(() => useStore.setState({ projectId: 'p4' }))
  screen.getByRole('button', { name: '這不是問題' }).click()
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  expect(await stored('p4')).toBeNull()
  expect(await stored('p3')).toHaveProperty('two')
})

it('restores hints of one kind and keeps those of the other', async () => {
  const both = { 'ink:toFace': -5, 'outline:spike:x': 1 }
  await saveKumikoUiValue('p5', 'qualityDismissals', {
    one: both,
    two: { 'outline:spike:x': 1 },
  })
  act(() => useStore.setState({ projectId: 'p5' }))
  renderCard()
  expect(await screen.findByText('沒有問題')).toBeInTheDocument()
  expect(
    listDismissedGlyphIds({ one: both, two: { 'outline:a': 1 } }, 'comparison')
  ).toEqual(['one'])
  act(() => restoreDismissed(['one', 'two'], 'comparison'))
  await waitFor(async () =>
    expect(await loadKumikoUiValue('p5', 'qualityDismissals')).toEqual({
      one: { 'outline:spike:x': 1 },
      two: { 'outline:spike:x': 1 },
    })
  )
})

it('shows small differences of a good glyph only when asked', async () => {
  const user = userEvent.setup()
  renderCard(0.4)
  expect(screen.getByText('沒有問題')).toBeInTheDocument()
  expect(screen.queryByText(/^目前 /)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '看 1 項輕微差異' }))
  expect(screen.getByText(/^目前 /)).toBeInTheDocument()
})
