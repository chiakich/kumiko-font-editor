// @vitest-environment happy-dom
import 'fake-indexeddb/auto'

import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import type { FontAxis, FontData, GlyphData } from '@/domain'
import { FontSettingsModal } from '@/features/common/projectControl/FontSettingsModal'
import { saveFontSettings } from '@/features/common/projectControl/fontSettings/utils/saveFontSettings'
import { findRenamedAxes } from '@/font/renameAxes'
import { flushCurrentDraft } from '@/hooks/useFlushCurrentDraft'
import { buildKumikoUfoExportManifest } from '@/lib/github/sync/kumikoUfoSync'
import {
  loadProjectDraftMetadata,
  loadProjectGlyphGeometry,
  saveProjectDraft,
} from '@/lib/project/projectRepository'
import type { KumikoProjectDraft } from '@/lib/project/projectTypes'
import { useStore } from '@/store'
import { renderWithProviders } from './renderWithProviders'

vi.mock('@/lib/project/draftSaveWorkerClient', async () => {
  const { saveDraftSnapshot } = await import('@/lib/project/draftSave')
  return { saveDraftSnapshotInWorker: saveDraftSnapshot }
})

const axis = (name: string, tag: string): FontAxis => ({
  name,
  tag,
  label: name,
  minValue: 0,
  defaultValue: 0,
  maxValue: 100,
})

const layer = (id: string, type: 'master' | 'brace' | 'bracket') => ({
  id,
  name: id,
  type,
  associatedMasterId: type === 'master' ? id : 'Light',
  paths: [],
  componentRefs: [],
  componentIds: [],
  anchors: [],
  guidelines: [],
  metrics: { width: 500, lsb: 0, rsb: 0 },
})

const makeGlyph = (id: string): GlyphData => ({
  id,
  name: id,
  unicodes: [],
  layerOrder: ['Light', 'Bold', 'brace', 'bracket'],
  activeLayerId: 'Light',
  layers: {
    Light: layer('Light', 'master'),
    Bold: layer('Bold', 'master'),
    brace: {
      ...layer('brace', 'brace'),
      braceLocation: { Weight: 50, Width: 10 },
    },
    bracket: {
      ...layer('bracket', 'bracket'),
      bracketAxisRules: { Weight: { min: 70 } },
    },
  },
})

const makeFontData = (): FontData => ({
  glyphs: { A: makeGlyph('A'), B: makeGlyph('B') },
  glyphOrder: ['A', 'B'],
  unitsPerEm: 1000,
  axes: {
    axes: [axis('Weight', 'wght'), axis('Width', 'wdth')],
    mappings: [
      {
        inputLocation: { Weight: 1, Width: 2 },
        outputLocation: { Weight: 3, Width: 4 },
      },
    ],
  },
  sources: {
    Light: { id: 'Light', name: 'Light', location: { Weight: 0, Width: 0 } },
    Bold: { id: 'Bold', name: 'Bold', location: { Weight: 100, Width: 20 } },
  },
  exportInstances: [
    {
      id: 'i1',
      name: 'Medium',
      export: true,
      location: { Weight: 40, Width: 5 },
    },
  ],
})

const open = async (
  projectId: string,
  projectSourceData: KumikoProjectDraft['projectSourceData'] = null
) => {
  await saveProjectDraft({
    id: projectId,
    title: 'T',
    lastModified: 2,
    createdAt: 1,
    updatedAt: 2,
    sourceName: 'T',
    sourceType: 'local',
    githubSource: null,
    fontData: makeFontData(),
    projectMetadata: null,
    projectSourceData,
    projectSourceFormat: 'designspace',
    projectRoundTripFormat: null,
    projectGlyphsPackage: null,
  })
  const draft = await loadProjectDraftMetadata(projectId)
  useStore.getState().loadProjectState(projectId, 'T', draft!.fontData)
  useStore.setState({ editLocation: { Weight: 100, Width: 20 } })
  renderWithProviders(
    <FontSettingsModal
      fontData={useStore.getState().fontData}
      isOpen
      projectTitle="T"
      onClose={vi.fn()}
      onSave={saveFontSettings}
    />
  )
}

const rename = async (from: string, to: string) => {
  const user = userEvent.setup()
  const input = await screen.findAllByDisplayValue(from)
  await user.clear(input[0])
  await user.keyboard(to)
}

const apply = async () => {
  const before = useStore.getState().fontData!.axes
  await userEvent.click(screen.getByRole('button', { name: '套用' }))
  await waitFor(() =>
    expect(useStore.getState().fontData!.axes).not.toBe(before)
  )
  await flushCurrentDraft()
}

afterEach(() => useStore.getState().closeProjectState())

it('keeps masters, instances and special layers in place under the new name', async () => {
  await open('rename')
  expect(useStore.getState().fontData!.glyphs.A.layers).toBeUndefined()
  await rename('Weight', 'Dicke')
  await apply()

  const saved = (await loadProjectDraftMetadata('rename'))!.fontData
  expect(saved.axes!.axes.map(({ name }) => name)).toEqual(['Dicke', 'Width'])
  expect(saved.axes!.axes[0]).not.toHaveProperty('formerName')
  expect(saved.axes!.mappings[0].outputLocation).toEqual({ Dicke: 3, Width: 4 })
  expect(saved.sources!.Bold.location).toEqual({ Dicke: 100, Width: 20 })
  expect(saved.exportInstances![0].location).toEqual({ Dicke: 40, Width: 5 })
  expect(useStore.getState().editLocation).toEqual({ Dicke: 100, Width: 20 })
  for (const id of ['A', 'B']) {
    const { layers } = (await loadProjectGlyphGeometry('rename', id))!
    expect(layers!.brace.braceLocation).toEqual({ Dicke: 50, Width: 10 })
    expect(layers!.bracket.bracketAxisRules).toEqual({ Dicke: { min: 70 } })
  }

  useStore.temporal.getState().undo()
  const undone = useStore.getState().fontData!
  expect(undone.sources!.Bold.location).toEqual({ Weight: 100, Width: 20 })
  expect(undone.glyphs.A.layers!.brace.braceLocation).toEqual({
    Weight: 50,
    Width: 10,
  })
})

it('can swap the names of two axes', async () => {
  await open('swap')
  await rename('Weight', 'x')
  await rename('Width', 'Weight')
  await rename('x', 'Width')
  await apply()
  const saved = (await loadProjectDraftMetadata('swap'))!.fontData
  expect(saved.sources!.Bold.location).toEqual({ Width: 100, Weight: 20 })
  const { layers } = (await loadProjectGlyphGeometry('swap', 'A'))!
  expect(layers!.brace.braceLocation).toEqual({ Width: 50, Weight: 10 })
})

it('renames the axes of what a designspace says beside the masters', async () => {
  await open('designspace', {
    ufo: {
      designspacePath: 'T.designspace',
      designspace: {
        axes: [
          { name: 'Weight', tag: 'wght', minimum: 0, default: 0, maximum: 100 },
          { name: 'Width', tag: 'wdth', minimum: 0, default: 0, maximum: 100 },
        ],
        sources: ['Light', 'Gone'].map((name, index) => ({
          filename: `${name}.ufo`,
          name,
          location: { Weight: index * 60, Width: 0 },
        })),
        rules: [
          {
            name: 'heavy',
            conditions: { Weight: { minimum: 80 } },
            substitutions: [{ name: 'A', with: 'A.heavy' }],
          },
        ],
      },
      ufos: [
        {
          ufoId: 'Light',
          relativePath: 'Light.ufo',
          layers: [{ layerId: 'public.default', glyphDir: 'glyphs' }],
          contents: {},
          glyphOrder: [],
        },
      ],
    },
  } as unknown as KumikoProjectDraft['projectSourceData'])
  await rename('Weight', 'Dicke')
  await apply()
  const { designspace } = await buildKumikoUfoExportManifest('designspace')
  expect(designspace!.text).toContain('name="heavy"')
  expect(designspace!.text).toContain('Gone.ufo')
  expect(designspace!.text).toMatch(/name="Dicke"/)
  expect(designspace!.text).not.toMatch(/"Weight"/)
})

it('finds axes that were renamed since a file was read', () => {
  const file = [axis('Weight', 'wght'), axis('Width', 'wdth')]
  const now = (...names: [string, string][]) =>
    findRenamedAxes(
      file,
      names.map(([name, tag]) => axis(name, tag))
    )
  expect(now(['Weight', 'wght'], ['Width', 'wdth'])).toEqual({})
  expect(now(['Weight', 'wght'], ['Breite', 'wdth'])).toEqual({
    Width: 'Breite',
  })
  expect(now(['Width', 'wght'], ['Weight', 'wdth'])).toEqual({
    Weight: 'Width',
    Width: 'Weight',
  })
  expect(now(['Slant', 'slnt'], ['Width', 'wdth'])).toEqual({ Weight: 'Slant' })
  expect(now(['Width', 'wdth'])).toEqual({})
})
