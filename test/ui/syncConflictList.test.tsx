// @vitest-environment happy-dom
import { fireEvent, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

import { SyncConflictList } from '@/features/common/glyphInspector/components/SyncConflictList'
import {
  choiceForConflict,
  withConflictChoice,
} from '@/features/common/glyphInspector/utils/syncConflicts'
import type { SyncConflict, SyncConflictResolution } from '@/lib/github/sync'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

const conflict = (
  name: string,
  changes: Partial<SyncConflict> = {}
): SyncConflict => ({
  key: `glyph:${name}`,
  paths: [`Light.ufo/glyphs/${name}.glif`, `Bold.ufo/glyphs/${name}.glif`],
  glyphNames: [name],
  here: 'changed',
  upstream: 'changed',
  masters: [],
  isPartial: false,
  ...changes,
})

const chosen: Record<string, SyncConflictResolution>[] = []
function List({ conflicts }: { conflicts: SyncConflict[] }) {
  const [resolutions, setResolutions] = useState<
    Record<string, SyncConflictResolution>
  >({})
  chosen.push(resolutions)
  return (
    <SyncConflictList
      conflicts={conflicts}
      resolutions={resolutions}
      isApplying={false}
      onResolutionChange={(item, resolution) =>
        setResolutions((current) =>
          withConflictChoice(current, item, resolution)
        )
      }
      onResolveAll={() => {}}
    />
  )
}

describe('the list of sync conflicts', () => {
  beforeEach(() => {
    chosen.length = 0
    useStore.getState().closeProjectState()
    useStore.getState().loadProjectState('p', 'P', { glyphs: {} })
  })

  it('decides all files of a character at once', () => {
    renderWithProviders(
      <List
        conflicts={[
          conflict('uni5B57', {
            masters: [
              { name: 'Light', isChangedHere: true, isChangedUpstream: true },
              { name: 'Bold', isChangedHere: false, isChangedUpstream: true },
            ],
            isPartial: true,
          }),
          conflict('uni6C38'),
        ]}
      />
    )
    const rows = screen.getAllByRole('group')
    expect(rows).toHaveLength(2)
    const row = within(rows[0]!)
    expect(row.getByText('字')).toBeInTheDocument()
    expect(row.getByText('你改了 Light')).toBeInTheDocument()
    expect(row.getByText('別人改了 Light、Bold')).toBeInTheDocument()
    expect(screen.queryByText(/\.glif/)).toBeNull()
    expect(row.getByText(/只有一邊改過/)).toBeInTheDocument()
    expect(within(rows[1]!).queryByText(/只有一邊改過/)).toBeNull()

    fireEvent.click(row.getByText('採用別人的'))
    expect(chosen.at(-1)).toEqual({
      'Light.ufo/glyphs/uni5B57.glif': 'takeRemote',
      'Bold.ufo/glyphs/uni5B57.glif': 'takeRemote',
    })
    expect(row.getByText('採用別人的')).toHaveAttribute('aria-pressed', 'true')
  })

  it('says what taking a deletion does', () => {
    renderWithProviders(
      <List
        conflicts={[
          conflict('uni5B57', { upstream: 'deleted' }),
          conflict('uni6C38', { here: 'deleted' }),
          conflict('L', {
            here: 'renamed',
            formerName: 'A',
            upstream: 'renamed',
            upstreamName: 'A2',
          }),
        ]}
      />
    )
    const [deletedThere, deletedHere, renamed] = screen
      .getAllByRole('group')
      .map((row) => within(row))
    expect(deletedThere!.getByText('你改了這個字')).toBeInTheDocument()
    expect(deletedThere!.getByText('別人刪除了這個字')).toBeInTheDocument()
    expect(deletedThere!.getByText('跟著刪除')).toBeInTheDocument()
    expect(deletedHere!.getByText('永')).toBeInTheDocument()
    expect(deletedHere!.getByText('維持刪除')).toBeInTheDocument()
    expect(deletedHere!.getByText('採用別人的')).toBeInTheDocument()
    expect(renamed!.getByText(/原本叫「A」/)).toBeInTheDocument()
    expect(renamed!.getByText(/改成「A2」/)).toBeInTheDocument()
  })

  it('adds what is known about the outcome', () => {
    renderWithProviders(
      <List
        conflicts={[
          conflict('D', { upstream: 'deleted', mayBeCalled: 'D2' }),
          conflict('E', { breaksInterpolation: ['keepLocal'] }),
          conflict('F', { breaksInterpolation: ['keepLocal', 'takeRemote'] }),
        ]}
      />
    )
    const [renamed, one, both] = screen
      .getAllByRole('group')
      .map((row) => within(row))
    expect(renamed!.getByText(/已經改名為「D2」/)).toBeInTheDocument()
    expect(renamed!.getByTitle('D')).toBeInTheDocument()
    expect(one!.getByText(/保留你的.*無法內插/)).toBeInTheDocument()
    expect(both!.getByText(/不論選哪一邊.*無法內插/)).toBeInTheDocument()
  })

  it('lists project files by what they are', () => {
    const path = 'Light.ufo/kerning.plist'
    renderWithProviders(
      <List
        conflicts={[
          conflict(path, { key: path, glyphNames: [], paths: [path] }),
        ]}
      />
    )
    expect(screen.getByText('字距')).toBeInTheDocument()
    expect(screen.getByText(path)).toBeInTheDocument()
  })

  it('draws a long list in steps', () => {
    renderWithProviders(
      <List
        conflicts={Array.from({ length: 13_000 }, (_, index) =>
          conflict(`g${index}`)
        )}
      />
    )
    expect(screen.getAllByRole('group')).toHaveLength(50)
    fireEvent.click(screen.getByText('顯示更多'))
    expect(screen.getAllByRole('group')).toHaveLength(100)
  })
})

it('asks again once another file joined the conflict', () => {
  const former = conflict('A')
  const resolutions = withConflictChoice({}, former, 'keepLocal')
  expect(choiceForConflict(former, resolutions)).toBe('keepLocal')
  const paths = [...former.paths, 'Bold.ufo/bg/A.glif']
  expect(choiceForConflict({ paths }, resolutions)).toBeUndefined()
})
