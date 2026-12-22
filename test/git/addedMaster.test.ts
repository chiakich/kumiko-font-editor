import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseDesignspace } from '@/lib/fontFormats/designspace'
import { importUfoWorkspaceEntries } from '@/lib/fontFormats/ufoFormat'
import { addMasterToProject } from '@/lib/project/addMasterFromBinary'
import {
  loadKumikoProjectRecord,
  saveKumikoGlyphRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { heads, resetRemote } from './fakeRemote'

vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))

const { BASE, glif, setup } = await import('./multiMasterHarness')

beforeEach(resetRemote)

type Project = Awaited<ReturnType<typeof setup>>
const widthOf = (text: string | undefined) =>
  text && /advance width="(\d+)"/.exec(text)?.[1]
const only = (ufo: string) =>
  Object.fromEntries(
    Object.entries(BASE).filter(([path]) => path.startsWith(`${ufo}/`))
  )
const inFolder = (files: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(files).map(([path, text]) => [`sources/${path}`, text])
  )
const setRecord = async (id: string, change: object) =>
  saveKumikoProjectRecord({
    ...(await loadKumikoProjectRecord(id))!,
    ...change,
    syncDirty: 1,
  })
const addBlack = async (id: string) => {
  const { sources } = (await loadKumikoProjectRecord(id))!
  await setRecord(id, {
    axes: {
      axes: [
        {
          name: 'Weight',
          tag: 'wght',
          label: 'Weight',
          minValue: 100,
          defaultValue: 100,
          maxValue: 900,
        },
      ],
      mappings: [],
    },
  })
  await addMasterToProject({
    projectId: id,
    now: 2,
    method: 'copy',
    baseSourceId: Object.keys(sources!)[0],
    source: {
      id: 'source-black',
      name: 'Black',
      location: { Weight: 900 },
    } as never,
  })
}
const start = async (id: string, files: Record<string, string> = BASE) => {
  const project = await setup(id, {}, files)
  await addBlack(id)
  await project.setWidth('A', 'source-black', 999)
  return project
}
const changedPaths = (
  before: Record<string, string>,
  after: Record<string, string>
) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    // The first send of a glyph rewrites its file in Kumiko's own layout.
    .filter((path) =>
      path.endsWith('.glif')
        ? widthOf(before[path]) !== widthOf(after[path])
        : before[path] !== after[path]
    )
    .sort()
const merge = (project: Project, sha: string) => {
  heads.set('owner/repo:main', sha)
  return project.pull()
}
const sourceNames = (text: string) =>
  parseDesignspace(text, 'Font.designspace').sources.map(({ name }) => name)

describe.each([
  ['a designspace', '', BASE],
  ['a designspace in a folder', 'sources/', inFolder(BASE)],
  ['a single UFO', '', only('Light.ufo')],
  ['a single UFO in a folder', 'sources/', inFolder(only('Light.ufo'))],
])('a master added to %s', (name, folder, files) => {
  const send = async (id: string) => {
    const project = await start(id, files)
    const sha = await project.send()
    return { project, sha, sent: await project.filesAt(sha) }
  }

  it('is sent and can be imported again', async () => {
    const { project, sha, sent } = await send(`send ${name}`)
    expect(widthOf(sent[`${folder}Black.ufo/glyphs/A.glif`])).toBe('999')
    expect(widthOf(sent[`${folder}Black.ufo/glyphs/B.glif`])).toBe('500')
    expect(widthOf(sent[`${folder}Light.ufo/glyphs/A.glif`])).toBe('500')

    const { fontData } = await importUfoWorkspaceEntries(
      Object.entries(sent).map(([relativePath, text]) => ({
        relativePath,
        text,
      })),
      { title: 'Font', sourceFolderName: 'repo' } as never
    )
    expect(fontData.sources?.Black.location).toEqual({ Weight: 900 })
    expect(fontData.glyphs.A.layers?.Black.metrics.width).toBe(999)
    expect(fontData.glyphs.A.layers?.Light.metrics.width).toBe(500)

    // Adding a master is no reason to rewrite the files of the others.
    expect(sent[`${folder}Light.ufo/glyphs/B.glif`]).toBe(
      files[`${folder}Light.ufo/glyphs/B.glif`]
    )
    expect(await project.send()).toBe(sha)
  })

  it('keeps its files when it changes later', async () => {
    const id = `edit ${name}`
    const { project, sent } = await send(id)
    const { sources } = (await loadKumikoProjectRecord(id))!
    await project.setWidth('B', 'source-black', 888)
    const edited = await project.filesAt(await project.send())
    expect(changedPaths(sent, edited)).toEqual([
      `${folder}Black.ufo/glyphs/B.glif`,
    ])
    await setRecord(id, {
      sources: {
        ...sources,
        'source-black': {
          ...sources!['source-black'],
          name: 'Heavy',
          location: { Weight: 850 },
        },
      },
    })
    const renamed = await project.filesAt(await project.send())
    // Kumiko also lists the masters in each lib.plist.
    expect(
      changedPaths(edited, renamed).filter(
        (path) => !path.endsWith('lib.plist')
      )
    ).toEqual([expect.stringMatching(/^(sources\/)?Font\.designspace$/)])
  })

  it('takes updates once it is merged', async () => {
    const id = `merged ${name}`
    const { project, sha } = await send(id)
    await merge(
      project,
      await project.commit(
        { [`${folder}Black.ufo/glyphs/B.glif`]: glif('B', 870) },
        sha
      )
    )
    const { layers } = (await project.glyphs()).get('B')!
    expect(layers['source-black'].metrics.width).toBe(870)
    expect(Object.values(layers).map((l) => l.metrics.width)).not.toContain(0)
    expect(Object.keys(layers)).not.toContain('Black')
  })
})

it.each([true, false])(
  'does not stop updates of the other masters (sent: %s)',
  async (isSent) => {
    const project = await start(`pull ${isSent}`)
    if (isSent) await project.send()
    await merge(
      project,
      await project.commit(
        { 'Light.ufo/glyphs/C.glif': glif('C', 432) },
        project.base
      )
    )
    const { layers } = (await project.glyphs()).get('C')!
    expect(layers.Light.metrics.width).toBe(432)
    expect(layers['source-black'].metrics.width).toBe(500)
    const sent = await project.filesAt(await project.send())
    expect(widthOf(sent['Light.ufo/glyphs/C.glif'])).toBe('432')
    expect(widthOf(sent['Black.ufo/glyphs/A.glif'])).toBe('999')
    expect(sourceNames(sent['Font.designspace'])).toEqual([
      'Light',
      'Bold',
      'Black',
    ])
  }
)

it('has no file for a glyph that is not drawn in it', async () => {
  const project = await start('partial')
  const glyph = (await project.glyphs()).get('C')!
  const layers = { ...glyph.layers }
  delete layers['source-black']
  await saveKumikoGlyphRecord({ ...glyph, layers })
  const sent = await project.filesAt(await project.send())
  expect(sent['Black.ufo/glyphs/C.glif']).toBeUndefined()
  expect(sent['Black.ufo/glyphs/contents.plist']).not.toContain('C.glif')
  await project.setWidth('C', 'Light', 510)
  const next = await project.filesAt(await project.send())
  expect(changedPaths(sent, next)).toEqual(['Light.ufo/glyphs/C.glif'])
})

it('leaves the designspace when it is deleted again', async () => {
  const project = await start('deleted')
  const sent = await project.filesAt(await project.send())
  const { sources } = (await loadKumikoProjectRecord('deleted'))!
  const rest = { ...sources }
  delete rest['source-black']
  await setRecord('deleted', { sources: rest })
  await project.setWidth('A', 'Light', 510)
  const next = await project.filesAt(await project.send())
  expect(changedPaths(sent, next)).toEqual([
    'Bold.ufo/lib.plist',
    'Font.designspace',
    'Light.ufo/glyphs/A.glif',
    'Light.ufo/lib.plist',
  ])
  expect(sourceNames(next['Font.designspace'])).toEqual(['Light', 'Bold'])
  await merge(
    project,
    await project.commit(
      {
        'Font.designspace': next['Font.designspace'].replace('"900"', '"950"'),
      },
      heads.get('contributor/repo:draft')!
    )
  )
})

it('does not write other outlines into the file of a deleted master', async () => {
  const project = await setup('without bold', {})
  const { sources } = (await loadKumikoProjectRecord('without bold'))!
  await setRecord('without bold', { sources: { Light: sources!.Light } })
  const glyph = (await project.glyphs()).get('A')!
  await saveKumikoGlyphRecord({
    ...glyph,
    layers: { Light: glyph.layers.Light },
  })
  await project.setWidth('A', 'Light', 510)
  const sent = await project.filesAt(await project.send())
  expect(widthOf(sent['Light.ufo/glyphs/A.glif'])).toBe('510')
  expect(changedPaths(BASE, sent).filter((p) => p.startsWith('Bold'))).toEqual(
    []
  )
})

it('has to be sent before switching to another version', async () => {
  const project = await start('switch')
  await saveKumikoProjectRecord({
    ...(await loadKumikoProjectRecord('switch'))!,
    syncDirty: 0,
  })
  for (const glyph of (await project.glyphs()).values()) {
    await saveKumikoGlyphRecord({ ...glyph, syncDirty: 0 })
  }
  await expect(project.switchTo('other', false)).rejects.toThrow('請先送出')
})
