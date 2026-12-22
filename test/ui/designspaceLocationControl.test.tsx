// @vitest-environment happy-dom
import { screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { DesignspaceLocationControl } from '@/features/editor/canvas/workspace/components/DesignspaceLocationControl'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

afterEach(() => useStore.getState().closeProjectState())

it.each<[string, [number, number][], string]>([
  [
    'forwards',
    [
      [0, 60],
      [10, 180],
    ],
    '10',
  ],
  [
    'backwards',
    [
      [0, 180],
      [10, 60],
    ],
    '0',
  ],
])(
  'shows the value for the user with a map that runs %s',
  (_, mapping, shown) => {
    useStore.getState().loadProjectState('p', 'T', {
      glyphs: {},
      unitsPerEm: 1000,
      axes: {
        axes: [
          {
            name: 'Slant',
            label: 'Slant',
            tag: 'slnt',
            minValue: 0,
            defaultValue: 0,
            maxValue: 10,
            mapping,
          },
        ],
        mappings: [],
      },
      sources: {
        A: { id: 'A', name: 'A', location: { Slant: 60 } },
        B: { id: 'B', name: 'B', location: { Slant: 180 } },
      },
    })
    useStore.getState().setEditLocation({ Slant: 180 })
    renderWithProviders(<DesignspaceLocationControl />)
    expect(screen.getByText(shown)).toBeTruthy()
    expect(useStore.getState().activeMasterId).toBe('B')
  }
)
