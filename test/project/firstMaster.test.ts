import 'fake-indexeddb/auto'
import { beforeEach, expect, it } from 'vitest'
import type { FontSource, KerningPair } from '@/domain'
import { getGlyphMasterLayerForSource } from '@/font/designspaceLocation'
import { createNewBlankProject } from '@/features/home/utils/createNewProject'
import { toSourceDrafts } from '@/features/common/projectControl/fontSettings/utils/model'
import {
  getGenericExportSources,
  resolveUfoKerningPairs,
} from '@/lib/github/sync/ufoExportSources'
import { addMasterToProject } from '@/lib/project/addMasterFromBinary'
import {
  loadProjectDraft,
  loadProjectDraftMetadata,
  saveProjectUiState,
} from '@/lib/project/projectRepository'
import {
  loadKumikoGlyphRecord,
  loadKumikoProjectRecord,
  makeKumikoGlyphKey,
  saveKumikoGlyphRecordBatch,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { useStore } from '@/store'

const bold: FontSource = {
  id: 'source-bold',
  name: 'Bold',
  location: { Weight: 700 },
}
const kern = (left: string, value: number): KerningPair => ({
  left: { kind: 'glyph', glyph: left },
  right: { kind: 'glyph', glyph: 'A' },
  value,
})

let projectId: string
beforeEach(async () => {
  projectId = (await createNewBlankProject('Test')).id
})

it('copies the first master of a font that never had sources', async () => {
  const project = (await loadKumikoProjectRecord(projectId))!
  await saveKumikoProjectRecord({
    ...project,
    kerningPairs: [kern('A', -10)],
    verticalKerningPairs: [kern('A', -7)],
  })
  const { fontData } = (await loadProjectDraftMetadata(projectId))!
  const [first] = toSourceDrafts(fontData)
  expect(first.id).toBe('public.default')

  const result = await addMasterToProject({
    projectId,
    source: bold,
    now: 1,
    method: 'copy',
    baseSourceId: first.id,
  })
  expect(result.matchedCount).toBe(1)

  const saved = (await loadProjectDraft(projectId))!.fontData
  expect(Object.keys(saved.sources!)).toEqual(['public.default', 'source-bold'])
  expect(saved.kerningPairsByMaster).toEqual({
    'source-bold': [kern('A', -10)],
  })
  expect(saved.verticalKerningPairsByMaster).toEqual({
    'source-bold': [kern('A', -7)],
  })
  for (const id of Object.keys(saved.sources!)) {
    expect(
      getGlyphMasterLayerForSource(saved.glyphs['.notdef'], id)
    ).toBeTruthy()
  }
})

it('gives an added master its own kerning', async () => {
  const draft = (await loadProjectDraft(projectId))!
  useStore.getState().loadProjectState(projectId, 'Test', {
    ...draft.fontData,
    kerningPairs: [kern('A', -10)],
  })
  useStore.getState().applyImportedMaster({ source: bold, layersByGlyphId: {} })
  const { fontData } = useStore.getState()
  expect(Object.keys(fontData!.sources!)).toEqual([
    'public.default',
    'source-bold',
  ])
  expect(fontData!.kerningPairsByMaster).toEqual({ 'source-bold': [] })
})

it('repairs projects whose first master names no layer', async () => {
  const project = (await loadKumikoProjectRecord(projectId))!
  await saveKumikoProjectRecord({
    ...project,
    sources: {
      default: { id: 'default', name: 'Light', location: {} },
      [bold.id]: bold,
    },
    kerningPairs: [kern('A', -10), kern('B', -10)],
    kerningPairsByMaster: { default: [kern('A', -30)] },
  })

  const { fontData } = (await loadProjectDraftMetadata(projectId))!
  const saved = (await loadKumikoProjectRecord(projectId))!
  for (const { sources, kerningPairs, kerningPairsByMaster } of [
    fontData,
    saved,
  ]) {
    expect(Object.values(sources!).map(({ id, name }) => [id, name])).toEqual([
      ['public.default', 'Light'],
      ['source-bold', 'Bold'],
    ])
    expect(kerningPairs).toEqual([kern('B', -10), kern('A', -30)])
    expect(kerningPairsByMaster).toEqual({
      'source-bold': [kern('A', -10), kern('B', -10)],
    })
  }
  expect(saved.updatedAt).toBe(project.updatedAt)

  const ufos = getGenericExportSources(saved).map(({ source }) => source)
  expect(ufos.map(({ ufoId, defaultLayerId }) => [ufoId, defaultLayerId]))
    // The id its files were last pushed under.
    .toEqual([
      ['default', 'public.default'],
      ['source-bold', 'source-bold'],
    ])
  expect(resolveUfoKerningPairs(saved, 'default')).toEqual(saved.kerningPairs)
  expect(resolveUfoKerningPairs(saved, 'source-bold')).toEqual([
    kern('A', -10),
    kern('B', -10),
  ])
})

it('names the first master when only the added one was saved', async () => {
  const project = (await loadKumikoProjectRecord(projectId))!
  await saveKumikoProjectRecord({ ...project, sources: { [bold.id]: bold } })
  const { fontData } = (await loadProjectDraftMetadata(projectId))!
  expect(Object.keys(fontData.sources!)).toEqual([
    'public.default',
    'source-bold',
  ])
})

it('leaves other sources alone', async () => {
  const project = (await loadKumikoProjectRecord(projectId))!
  const sources = { m01: { ...bold, id: 'm01' } }
  await saveKumikoProjectRecord({ ...project, sources })
  const { fontData } = (await loadProjectDraftMetadata(projectId))!
  expect(fontData.sources).toEqual(sources)
})

it('keeps the first master deleted', async () => {
  const project = (await loadKumikoProjectRecord(projectId))!
  const sources = { [bold.id]: bold }
  await saveKumikoProjectRecord({
    ...project,
    sources,
    kerningPairsByMaster: { [bold.id]: [] },
  })
  const { fontData } = (await loadProjectDraftMetadata(projectId))!
  expect(fontData.sources).toEqual(sources)
})

it('moves outlines and the selection of the old first master along', async () => {
  const project = (await loadKumikoProjectRecord(projectId))!
  await saveKumikoProjectRecord({
    ...project,
    sources: { default: { id: 'default', name: 'Light', location: {} } },
  })
  const notdef = (await loadKumikoGlyphRecord(
    makeKumikoGlyphKey(projectId, '.notdef')
  ))!
  const first = { ...notdef.layers['public.default'], paths: [] }
  const path = { id: 'p', closed: true, nodes: [] }
  const drawn = {
    ...first,
    id: 'default',
    associatedMasterId: 'default',
    paths: [path],
    metrics: { ...first.metrics, width: 555 },
  }
  await saveKumikoGlyphRecordBatch([
    {
      ...notdef,
      layers: { 'public.default': first, default: drawn },
      layerOrder: ['public.default', 'default'],
    },
    {
      ...notdef,
      glyphId: 'only',
      layers: { default: drawn },
      layerOrder: ['default'],
    },
    {
      ...notdef,
      glyphId: 'blank',
      layers: {
        'public.default': { ...first, paths: [path] },
        default: {
          ...drawn,
          paths: [],
          metrics: { ...first.metrics, width: 777 },
        },
      },
      layerOrder: ['public.default', 'default'],
    },
    {
      ...notdef,
      glyphId: 'space',
      layers: {
        'public.default': first,
        default: {
          ...drawn,
          paths: [],
          metrics: { ...first.metrics, width: 222 },
        },
      },
      layerOrder: ['public.default', 'default'],
    },
  ])
  await saveProjectUiState(projectId, {
    selectedLayerId: 'default',
    activeMasterId: 'default',
  })

  const { fontData, projectUiState } =
    (await loadProjectDraftMetadata(projectId))!
  expect(projectUiState).toEqual({
    selectedLayerId: 'public.default',
    activeMasterId: 'public.default',
  })
  expect(fontData.glyphs['.notdef'].layerOrder).toEqual([
    'public.default',
    'default-backup',
  ])
  const read = async (glyphId: string) =>
    Object.values(
      (await loadKumikoGlyphRecord(makeKumikoGlyphKey(projectId, glyphId)))!
        .layers
    ).map(({ id, type, metrics }) => [id, type, metrics.width])
  expect(await read('.notdef')).toEqual([
    ['public.default', 'master', 555],
    ['default-backup', 'backup', 1000],
  ])
  expect(await read('only')).toEqual([['public.default', 'master', 555]])
  expect(await read('blank')).toEqual([
    ['public.default', 'master', 1000],
    ['default-backup', 'backup', 777],
  ])
  expect(await read('space')).toEqual([
    ['public.default', 'master', 222],
    ['default-backup', 'backup', 1000],
  ])
})
