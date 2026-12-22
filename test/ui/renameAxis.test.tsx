// @vitest-environment happy-dom
import 'fake-indexeddb/auto'

import { cleanup, screen, waitFor } from '@testing-library/react'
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

// Typing in the whole dialog takes seconds on slow machines.
vi.setConfig({ testTimeout: 30_000 })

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
  useStore.getState().setActiveMasterId('Bold')
  renderDialog()
}

const renderDialog = () =>
  renderWithProviders(
    <FontSettingsModal
      fontData={useStore.getState().fontData}
      isOpen
      projectTitle="T"
      onClose={vi.fn()}
      onSave={saveFontSettings}
    />
  )

const rename = async (from: string, to: string) => {
  const user = userEvent.setup()
  const input = await screen.findAllByDisplayValue(from)
  await user.clear(input[0])
  await user.keyboard(to)
}

const openTab = (index: number) =>
  userEvent.click(screen.getAllByRole('tab')[index])

const reopen = () => {
  cleanup()
  renderDialog()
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
  expect(useStore.getState().editLocation).toEqual({ Weight: 100, Width: 20 })
  useStore.temporal.getState().redo()
  expect(useStore.getState().editLocation).toEqual({ Dicke: 100, Width: 20 })
})

it('follows a name that changes again after the masters were edited', async () => {
  await open('again')
  await rename('Weight', 'Dicke')
  await openTab(1)
  await rename('Bold', 'Fett')
  await openTab(0)
  await rename('Dicke', 'Heft')
  await apply()
  const { fontData } = useStore.getState()
  expect(fontData!.sources!.Bold).toMatchObject({
    name: 'Fett',
    location: { Heft: 100, Width: 20 },
  })
  expect(fontData!.glyphs.A.layers!.brace.braceLocation).toEqual({
    Heft: 50,
    Width: 10,
  })
})

it('changes nothing when an edited name is changed back', async () => {
  await open('back')
  await rename('Weight', 'Dicke')
  await openTab(1)
  await rename('Bold', 'Fett')
  await openTab(0)
  await rename('Dicke', 'Weight')
  await userEvent.click(screen.getByRole('button', { name: '套用' }))
  const { sources } = useStore.getState().fontData!
  expect(sources!.Bold.name).toBe('Fett')
  expect(sources!.Bold.location).toEqual({ Weight: 100, Width: 20 })
})

it('loses no value when two axes have the same name for a while', async () => {
  await open('same')
  await rename('Weight', 'Width')
  await openTab(1)
  await rename('Bold', 'Fett')
  await openTab(0)
  await apply()
  const { sources } = useStore.getState().fontData!
  expect(sources!.Bold.location).toEqual({ Weight: 100, Width: 20 })

  reopen()
  await rename('Width', 'Weight')
  await apply()
  const { fontData } = useStore.getState()
  expect(fontData!.sources!.Bold.location).toEqual({ Weight: 100, Width: 20 })
  const { layers } = (await loadProjectGlyphGeometry('same', 'A'))!
  expect(layers!.brace.braceLocation).toEqual({ Weight: 50, Width: 10 })
})

it('keeps the masters on their axis when a new one of the same name is renamed', async () => {
  await open('added')
  await rename('Weight', 'weight')
  await apply()
  reopen()
  await userEvent.click(screen.getAllByRole('button', { name: '新增' }).at(-1)!)
  await rename('slant', 'weight')
  await apply()
  reopen()
  const user = userEvent.setup()
  await user.clear((await screen.findAllByDisplayValue('weight')).at(-1)!)
  await user.keyboard('grade')
  await apply()
  const { axes, sources } = useStore.getState().fontData!
  expect(axes!.axes.map(({ name }) => name)).toEqual([
    'weight',
    'Width',
    'grade',
  ])
  expect(sources!.Bold.location).toEqual({ weight: 100, Width: 20 })
})

it.each([
  { id: 'added-first', isEditedBetween: false },
  { id: 'edited-between', isEditedBetween: true },
])(
  'follows a renamed axis when a new one takes its former name ($id)',
  async ({ id, isEditedBetween }) => {
    await open(id)
    await rename('Weight', 'weight')
    await apply()
    reopen()
    const add = screen.getAllByRole('button', { name: '新增' }).at(-1)!
    if (isEditedBetween) {
      await userEvent.click(add)
      await rename('slant', 'weight')
      await openTab(1)
      await rename('Bold', 'Fett')
      await openTab(0)
      await rename('weight', 'Grade')
    } else {
      await rename('weight', 'Grade')
      await userEvent.click(add)
      await rename('slant', 'weight')
      await openTab(1)
      await rename('Bold', 'Fett')
      await openTab(0)
      await rename('weight', 'Slant')
    }
    await apply()
    const { axes, exportInstances, glyphs, sources } =
      useStore.getState().fontData!
    expect(axes!.axes.map(({ name }) => name)).toEqual([
      'Grade',
      'Width',
      isEditedBetween ? 'weight' : 'Slant',
    ])
    expect(sources!.Bold.location).toEqual({ Grade: 100, Width: 20 })
    expect(exportInstances![0].location).toEqual({ Grade: 40, Width: 5 })
    expect(glyphs.A.layers!.brace.braceLocation).toEqual({
      Grade: 50,
      Width: 10,
    })
  }
)

it('can take the name of an axis that was removed', async () => {
  await open('removed')
  await userEvent.click(screen.getAllByRole('button', { name: '移除' })[1])
  await rename('Weight', 'Width')
  await apply()
  const { fontData } = useStore.getState()
  expect(fontData!.sources!.Bold.location).toEqual({ Width: 100 })
  expect(fontData!.glyphs.A.layers!.brace.braceLocation).toEqual({ Width: 50 })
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
            substitutions: [{ name: 'C', with: 'A' }],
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
  const weight = [100, 400, 900]
  const width = [75, 100, 125]
  const file = [
    { name: 'Weight', tag: 'wght', range: weight },
    { name: 'Width', tag: 'wdth', range: width },
  ]
  const now = (...axes: [string, string, number[]?][]) =>
    findRenamedAxes(
      file,
      axes.map(([name, tag, range = tag === 'wght' ? weight : width]) => ({
        name,
        tag,
        range,
      }))
    )
  expect(now(['Weight', 'wght'], ['Width', 'wdth'])).toEqual({})
  expect(now(['Weight', 'wght'], ['Breite', 'wdth'])).toEqual({
    Width: 'Breite',
  })
  expect(now(['Width', 'wght'], ['Weight', 'wdth'])).toEqual({
    Weight: 'Width',
    Width: 'Weight',
  })
  expect(now(['Weight', 'wdth', weight], ['Width', 'wght', width])).toEqual({})
  expect(now(['Dicke', 'DICK', weight], ['Width', 'wdth'])).toEqual({
    Weight: 'Dicke',
  })
  expect(now(['Slant', 'slnt', [-9, 0, 0]], ['Width', 'wdth'])).toEqual({})
  expect(now(['Width', 'wdth'])).toEqual({})
})

it('completes the map of an axis that gets another range, and only then', async () => {
  await open('range')
  const mapping: [number, number][] = [
    [20, 40],
    [80, 160],
  ]
  useStore.setState(({ fontData }) => ({
    fontData: {
      ...fontData!,
      axes: {
        ...fontData!.axes!,
        axes: fontData!.axes!.axes.map((item, index) =>
          index === 0 ? { ...item, mapping } : item
        ),
      },
    },
  }))
  reopen()
  await rename('Weight', 'Dicke')
  await apply()
  const listAxes = () => useStore.getState().fontData!.axes!.axes
  expect(listAxes()[0]).toMatchObject({ name: 'Dicke', mapping })

  reopen()
  await rename('100', '140')
  await apply()
  expect(listAxes()[0]).toMatchObject({
    maxValue: 140,
    mapping: [[0, 20], ...mapping, [140, 220]],
  })
  expect(listAxes()[1]).toEqual(axis('Width', 'wdth'))
})
