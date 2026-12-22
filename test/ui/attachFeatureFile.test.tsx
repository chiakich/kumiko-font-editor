// @vitest-environment happy-dom
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'
import { FeatureIndexView } from '@/features/featureWorkspace/FeatureIndexView'
import { SidePanelElementContext } from '@/features/featureWorkspace/sidePanelElement'
import { generateFea } from '@/lib/openTypeFeatures'
import {
  importFea,
  makeFontData,
} from '../openTypeFeatures/openTypeFeatureTestHelpers'
import { renderWithProviders } from './renderWithProviders'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))
vi.mock('@/features/featureWorkspace/useFeatureSpecimens', () => ({
  useFeatureSpecimens: () => ({ byTag: null, isLoading: false }),
}))

it.each([
  ['改用檔案的', ['pos a b -70;']],
  ['保留專案的', ['pos a b -50;']],
  ['兩份都留', ['pos a b -50;', 'pos a b -70;']],
])('asks about kerning the project already has: %s', async (choice, rules) => {
  const user = userEvent.setup()
  const latest = { state: importFea('feature kern { pos a b -50; } kern;') }
  function Host() {
    const [state, setState] = useState(latest.state)
    const [panel, setPanel] = useState<HTMLElement | null>(null)
    latest.state = state
    return (
      <SidePanelElementContext value={panel}>
        <div ref={setPanel} />
        <FeatureIndexView
          state={state}
          fontData={makeFontData(['a', 'b'])}
          diagnostics={[]}
          suggestions={[]}
          onStateChange={setState}
          onOpenRow={vi.fn()}
          onAcceptSuggestion={vi.fn()}
          onIgnoreSuggestion={vi.fn()}
        />
      </SidePanelElementContext>
    )
  }
  renderWithProviders(<Host />)
  const input = await waitFor(() => {
    const element = document.querySelector<HTMLInputElement>('input[type=file]')
    expect(element).toBeTruthy()
    return element!
  })
  const before = latest.state
  await user.upload(
    input,
    new File(['feature kern { pos a b -70; } kern;'], 'a.fea', {
      type: 'text/plain',
    })
  )
  const button = await screen.findByRole('button', { name: choice })
  expect(latest.state).toBe(before)
  await user.click(button)
  const text = generateFea(latest.state).text
  expect(text.match(/pos a b [^;]+;/g)).toEqual(rules)
  expect(screen.queryByRole('button', { name: choice })).toBeNull()
})
