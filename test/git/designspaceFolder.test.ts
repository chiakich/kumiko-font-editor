import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  designspaceToFontAxes,
  parseDesignspace,
} from '@/lib/fontFormats/designspace'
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

const { BASE, designspace, glif, setup } = await import('./multiMasterHarness')

beforeEach(resetRemote)

const widthOf = (text: string) => /advance width="(\d+)"/.exec(text)?.[1]

const FOLDERS = [
  { name: 'at the root', ufos: '', path: 'Font.designspace', toUfos: '' },
  {
    name: 'beside the UFOs in a folder',
    ufos: 'sources/',
    path: 'sources/Font.designspace',
    toUfos: '',
  },
  {
    name: 'above the UFOs',
    ufos: 'sources/masters/',
    path: 'sources/Font.designspace',
    toUfos: './masters/',
  },
  {
    name: 'in a folder of its own',
    ufos: 'masters/',
    path: 'sources/Font.designspace',
    toUfos: '../masters/',
  },
]

describe.each(FOLDERS)(
  'a designspace $name',
  ({ name, ufos, path, toUfos }) => {
    const relocate = (files: Record<string, string>) =>
      Object.fromEntries(
        Object.entries(files).map(([file, text]) =>
          file === 'Font.designspace'
            ? [path, text.replaceAll('filename="', `filename="${toUfos}`)]
            : [`${ufos}${file}`, text]
        )
      )
    const files = relocate({
      ...BASE,
      'Font.designspace': designspace(700).replace(
        '</sources>',
        '<source filename="Bold.ufo" name="Middle" layer="middle"><location><dimension name="Weight" xvalue="400"/></location></source></sources>'
      ),
    })

    it('sends each master to its own file', async () => {
      const project = await setup(`send ${name}`, {}, files)
      await project.setWidth('A', 'Bold', 777)
      const sent = await project.filesAt(await project.send())
      expect(widthOf(sent[`${ufos}Light.ufo/glyphs/A.glif`])).toBe('500')
      expect(widthOf(sent[`${ufos}Bold.ufo/glyphs/A.glif`])).toBe('777')
      expect(sent[path]).toBe(files[path])
    })

    it('changes only what was edited in the designspace', async () => {
      const id = `settings ${name}`
      const project = await setup(id, {}, files)
      const record = (await loadKumikoProjectRecord(id))!
      const before = parseDesignspace(files[path])
      await saveKumikoProjectRecord({
        ...record,
        syncDirty: 1,
        axes: designspaceToFontAxes({
          ...before,
          axes: [{ ...before.axes[0], maximum: 900 }],
        }),
        sources: {
          ...record.sources,
          Bold: { ...record.sources!.Bold, location: { Weight: 900 } },
        },
      })
      const sent = await project.filesAt(await project.send())
      const after = parseDesignspace(sent[path])
      expect(after.axes[0].maximum).toBe(900)
      expect(
        after.sources.map(({ filename, name, layer, location }) => [
          filename,
          name,
          layer,
          location.Weight,
        ])
      ).toEqual([
        [`${toUfos}Light.ufo`, 'Light', undefined, 100],
        [`${toUfos}Bold.ufo`, 'Bold', undefined, 900],
        [`${toUfos}Bold.ufo`, 'Middle', 'middle', 400],
      ])
    })

    it('takes updates into the master they belong to', async () => {
      const project = await setup(`pull ${name}`, {}, files)
      heads.set(
        'owner/repo:main',
        await project.commit(
          { [`${ufos}Bold.ufo/glyphs/A.glif`]: glif('A', 888) },
          project.base
        )
      )
      await project.pull()
      const { layers } = (await project.glyphs()).get('A')!
      expect(layers.Light.metrics.width).toBe(500)
      expect(layers.Bold.metrics.width).toBe(888)
      expect(layers['public.default']).toBeUndefined()
    })
  }
)

const source = (filename: string, weight: number, attributes = '') =>
  `<source filename="${filename}" ${attributes}><location><dimension name="Weight" xvalue="${weight}"/></location></source>`
const withSources = (...sources: string[]) =>
  designspace(900).replace(
    /<sources>.*<\/sources>/,
    `<sources>${sources.join('')}</sources>`
  )
const sourcesIn = (text: string) =>
  parseDesignspace(text, 'Font.designspace').sources.map(
    ({ filename, name, layer, location }) => [
      filename,
      name,
      layer,
      location.Weight,
    ]
  )
const under = (ufo: string, folder: string) =>
  Object.fromEntries(
    Object.entries(BASE)
      .filter(([path]) => path.startsWith(`${ufo}/`))
      .map(([path, text]) => [`${folder}${path.slice(ufo.length)}`, text])
  )
type Project = Awaited<ReturnType<typeof setup>>
const changeSettings = async (id: string, change: object = {}) => {
  const record = (await loadKumikoProjectRecord(id))!
  await saveKumikoProjectRecord({
    ...record,
    unitsPerEm: 2000,
    ...change,
    syncDirty: 1,
  })
}
const pullFiles = async (project: Project, files: Record<string, string>) => {
  heads.set('owner/repo:main', await project.commit(files, project.base))
  await project.pull()
}

it('keeps an upstream move of a master renamed here', async () => {
  const project = await setup('renamed', {})
  const { sources } = (await loadKumikoProjectRecord('renamed'))!
  await changeSettings('renamed', {
    sources: { ...sources, Bold: { ...sources!.Bold, name: 'Heavy' } },
  })
  await project.send()
  await pullFiles(project, {
    'Font.designspace': designspace(900).replace(
      'xvalue="700"',
      'xvalue="900"'
    ),
  })
  await changeSettings('renamed', { unitsPerEm: 1024 })
  const sent = await project.filesAt(await project.send())
  expect(sourcesIn(sent['Font.designspace'])[1][3]).toBe(900)
})

it.each([
  ['the same name', 'name="M"'],
  ['only the same style name', 'stylename="Regular"'],
])('tells masters with %s apart', async (id, attributes) => {
  const text = (bold: number) =>
    withSources(
      source('Light.ufo', 100, attributes),
      source('Bold.ufo', bold, attributes)
    )
  const project = await setup(
    id,
    {},
    { ...BASE, 'Font.designspace': text(700) }
  )
  await pullFiles(project, { 'Font.designspace': text(800) })
  const [, bold] = Object.keys((await loadKumikoProjectRecord(id))!.sources!)
  await project.setWidth('A', bold, 777)
  await changeSettings(id)
  const sent = await project.filesAt(await project.send())
  expect(sourcesIn(sent['Font.designspace']).map((item) => item[3])).toEqual([
    100, 800,
  ])
  expect(widthOf(sent['Light.ufo/glyphs/A.glif'])).toBe('500')
  expect(widthOf(sent['Bold.ufo/glyphs/A.glif'])).toBe('777')
})

it.each([
  [
    'another folder has a UFO of the same name',
    withSources(
      source('Light.ufo', 100, 'name="Light"'),
      source('Bold.ufo', 700, 'name="Bold"')
    ),
    'old/Light.ufo',
  ],
  [
    'a UFO belongs to another designspace',
    withSources(
      source('Light.ufo', 100, 'name="Light"'),
      source('Bold.ufo', 700, 'name="Bold"')
    ),
    'Italic.ufo',
  ],
  [
    'the default layer is named',
    withSources(
      source('Light.ufo', 100, 'name="Light" layer="public.default"'),
      source('Bold.ufo', 700, 'name="Bold" layer="public.default"')
    ),
    'old/Bold.ufo',
  ],
])('writes only the masters it lists when %s', async (id, text, other) => {
  const files = {
    // First, so that a match by file name alone would find it.
    ...under('Light.ufo', other),
    [`${other}/glyphs/A.glif`]: glif('A', 333),
    ...BASE,
    'Font.designspace': text,
  }
  const project = await setup(id, {}, files)
  const [light, bold] = Object.keys(
    (await loadKumikoProjectRecord(id))!.sources!
  )
  const { layers } = (await project.glyphs()).get('A')!
  expect(layers[light].metrics.width).toBe(500)
  await project.setWidth('A', bold, 777)
  await changeSettings(id)
  const sent = await project.filesAt(await project.send())
  expect(sourcesIn(sent['Font.designspace'])).toEqual(sourcesIn(text))
  expect(widthOf(sent['Light.ufo/glyphs/A.glif'])).toBe('500')
  expect(widthOf(sent['Bold.ufo/glyphs/A.glif'])).toBe('777')
  for (const [path, content] of Object.entries(files)) {
    if (path.startsWith(other)) expect(sent[path], path).toBe(content)
  }
})

it('does not send outlines an older version put in the wrong layer', async () => {
  const project = await setup('misplaced', {})
  const glyph = (await project.glyphs()).get('A')!
  const pulled = {
    ...glyph,
    layers: { ...glyph.layers, 'public.default': glyph.layers.Bold },
  }
  await project.setWidth('B', 'Light', 510)
  await saveKumikoGlyphRecord(pulled)
  await expect(project.send()).rejects.toThrow('重新匯入')
})
