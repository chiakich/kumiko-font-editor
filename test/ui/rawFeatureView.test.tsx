// @vitest-environment happy-dom
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'
import { RawFeatureView } from '@/features/featureWorkspace/RawFeatureView'
import { SidePanelElementContext } from '@/features/featureWorkspace/sidePanelElement'
import { listWorkspaceFeatures } from '@/features/featureWorkspace/workspaceFeatureModel'
import {
  createEmptyOpenTypeFeaturesState,
  generateFea,
  setRawFeatureTextSource,
} from '@/lib/openTypeFeatures'
import { makeFontData } from '../openTypeFeatures/openTypeFeatureTestHelpers'
import { renderWithProviders } from './renderWithProviders'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

it('leaves a feature kept as text out of the font, and puts it back', async () => {
  const user = userEvent.setup()
  const source = 'feature ss01 {\n  sub a by a.ss01;\n} ss01;'
  const latest = {
    state: setRawFeatureTextSource(createEmptyOpenTypeFeaturesState(), source, {
      origin: 'manual-input',
    }),
  }
  const row = () => listWorkspaceFeatures(latest.state, [])[0]
  function Host() {
    const [state, setState] = useState(latest.state)
    latest.state = state
    return (
      <SidePanelElementContext value={document.body}>
        <RawFeatureView
          state={state}
          fontData={makeFontData(['a', 'a.ss01'])}
          tag="ss01"
          onStateChange={setState}
        />
      </SidePanelElementContext>
    )
  }
  renderWithProviders(<Host />)
  expect(screen.getByText(/sub a by a.ss01/)).toBeInTheDocument()

  const exportSwitch = screen.getByRole('checkbox', {
    name: '收進匯出的字型',
  })
  await user.click(exportSwitch)
  expect(generateFea(latest.state).text).not.toContain('a.ss01')
  expect(row()).toMatchObject({ tag: 'ss01', enabled: false, featureId: null })

  await user.click(exportSwitch)
  expect(generateFea(latest.state).text).toContain('a.ss01')
  expect(row()).toMatchObject({ enabled: true })
})
