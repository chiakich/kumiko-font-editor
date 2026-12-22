// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

import {
  GlyphInsightContext,
  idleGlyphInsight,
} from '@/features/editor/insight/glyphInsight'
import { GlyphInsightCard } from '@/features/editor/rightPanel/components/GlyphInsightCard'
import { loadKumikoUiValue } from '@/lib/project/kumikoProjectPersistence'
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

const renderCard = () =>
  renderWithProviders(
    <GlyphInsightContext.Provider
      value={{
        ...idleGlyphInsight,
        status: 'ready',
        sampleCount: 500,
        evaluation: evaluation(reason('ink:toFace', -5)),
      }}
    >
      <GlyphInsightCard />
    </GlyphInsightContext.Provider>
  )

it('remembers a dismissal for the project and can take it back', async () => {
  const user = userEvent.setup()
  const stored = (projectId: string) =>
    loadKumikoUiValue(projectId, 'qualityDismissals')
  act(() => useStore.setState({ projectId: 'p1' }))
  renderCard()
  expect(screen.getByText('1 項建議')).toBeInTheDocument()
  await waitFor(async () => {
    await user.click(screen.getByRole('button', { name: '這不是問題' }))
    expect(screen.getByText('良好')).toBeInTheDocument()
  })
  await waitFor(async () =>
    expect(await stored('p1')).toEqual({ one: { 'ink:toFace': -5 } })
  )

  act(() => useStore.setState({ projectId: 'p2' }))
  expect(await screen.findByText('1 項建議')).toBeInTheDocument()
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  act(() => useStore.setState({ projectId: 'p1' }))
  expect(await screen.findByText('良好')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: '還原' }))
  expect(screen.getByText('1 項建議')).toBeInTheDocument()
  await waitFor(async () => expect(await stored('p1')).toEqual({}))
  expect(await stored('p2')).toBeNull()
})
