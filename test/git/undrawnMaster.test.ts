import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { materializeUfoTree } from '@/lib/fontFormats/ufoMaterialize'
import { parseXmlPlist } from '@/lib/fontFormats/ufoPlist'
import { suspendContentHead } from '@/lib/git/contentHead'
import {
  deleteKumikoGlyphRecordBatch,
  loadKumikoProjectRecord,
  makeKumikoGlyphKey,
  saveKumikoGlyphRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import { heads, resetRemote } from './fakeRemote'

vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))

const { BASE, NAMES, fontinfo, glif, layercontents, lib, setup } =
  await import('./multiMasterHarness')
const { listing } = await import('./collaborationHarness')

type Files = Record<string, string>
type Project = Awaited<ReturnType<typeof start>>

beforeEach(resetRemote)

// Mid has A and D only.
const FILES: Files = {
  ...BASE,
  'Font.designspace': BASE['Font.designspace']!.replace(
    '</sources>',
    '<source filename="Mid.ufo" name="Mid"><location><dimension name="Weight" xvalue="400"/></location></source></sources>'
  ),
  'Mid.ufo/metainfo.plist': BASE['Light.ufo/metainfo.plist']!,
  'Mid.ufo/fontinfo.plist': fontinfo(880, 'Mid'),
  'Mid.ufo/lib.plist': lib(NAMES, { D: 'D.prod' }),
  'Mid.ufo/layercontents.plist': layercontents,
  'Mid.ufo/glyphs/contents.plist': listing(['A', 'D']),
  'Mid.ufo/glyphs/A.glif': glif('A', 550),
  'Mid.ufo/glyphs/D.glif': glif('D', 550),
  'Mid.ufo/bg/contents.plist': listing(['A']),
  'Mid.ufo/bg/A.glif': glif('A', 50),
}
// What Kumiko used to add when somebody edited B.
const BORROWED: Files = {
  'Mid.ufo/glyphs/contents.plist': listing(['A', 'D', 'B']),
  'Mid.ufo/glyphs/B.glif': glif('B', 500),
  'Mid.ufo/bg/contents.plist': listing(['A', 'B']),
  'Mid.ufo/bg/B.glif': glif('B', 50),
}

let count = 0
const start = async (files = FILES) => {
  count += 1
  const id = `undrawn-${count}`
  const project = await setup(id, {}, files)
  const changesOf = async (sha: string) => {
    const before = await project.filesAt(project.base)
    const after = await project.filesAt(sha)
    return [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter((path) => before[path] !== after[path])
      .sort()
  }
  const setProject = async (change: object) =>
    saveKumikoProjectRecord({
      ...(await loadKumikoProjectRecord(id))!,
      ...change,
      syncDirty: 1,
    })
  return { id, ...project, changesOf, setProject }
}

const addGlyph = async (t: Project, name: string, master: string) => {
  const { glyphOrder } = (await loadKumikoProjectRecord(t.id))!
  const model = (await t.glyphs()).get('C')!
  await saveKumikoGlyphRecord({
    ...model,
    glyphId: name,
    production: `${name}.prod`,
    layers: { [master]: model.layers[master]! },
    layerOrder: [master],
    sourceData: undefined,
    syncDirty: 1,
  })
  await t.setProject({ glyphOrder: [...glyphOrder, name] })
}

const removeGlyph = async (t: Project, name: string) => {
  await deleteKumikoGlyphRecordBatch([makeKumikoGlyphKey(t.id, name)])
  const { glyphOrder } = (await loadKumikoProjectRecord(t.id))!
  await t.setProject({ glyphOrder: glyphOrder.filter((id) => id !== name) })
}

// The files are in the repository, but no layer was made of them here.
const forgetLayer = async (t: Project, name: string, master: string) => {
  const glyph = (await t.glyphs()).get(name)!
  const layers = Object.fromEntries(
    Object.entries(glyph.layers).filter(([id]) => id !== master)
  )
  await saveKumikoGlyphRecord({
    ...glyph,
    layers,
    layerOrder: glyph.layerOrder.filter((id) => id !== master),
  })
}

const exported = async (id: string) => {
  const files: Files = {}
  for await (const { path, text } of materializeUfoTree({ projectId: id })) {
    files[path] = text
  }
  return files
}
const glifs = (files: Files) =>
  Object.keys(files)
    .filter((path) => path.endsWith('.glif'))
    .sort()

describe('a send', () => {
  it('writes an edited character only into the masters that have it', async () => {
    const t = await start()
    await t.setWidth('B', 'Light', 111)
    expect(await t.changesOf(await t.send())).toEqual([
      'Bold.ufo/bg/B.glif',
      'Bold.ufo/glyphs/B.glif',
      'Light.ufo/bg/B.glif',
      'Light.ufo/glyphs/B.glif',
    ])
  })

  it.each([
    ['Light', ['Light']],
    ['Bold', ['Bold', 'Light']],
  ])(
    'writes a character added in %s there and into the default master',
    async (master, masters) => {
      const t = await start()
      await addGlyph(t, 'E', master)
      expect(await t.changesOf(await t.send())).toEqual(
        masters.flatMap((name) => [
          `${name}.ufo/glyphs/E_.glif`,
          `${name}.ufo/glyphs/contents.plist`,
          `${name}.ufo/lib.plist`,
        ])
      )
      // The next one names it as before.
      await t.setWidth('E', master, 222)
      const sent = await t.filesAt(await t.send())
      expect(glifs(sent).filter((path) => path.includes('/E'))).toEqual(
        masters.map((name) => `${name}.ufo/glyphs/E_.glif`)
      )
    }
  )

  it('leaves a character out of a default master that came without it', async () => {
    const files = Object.fromEntries(
      Object.entries(FILES).filter(
        ([path]) => path !== 'Light.ufo/glyphs/C.glif'
      )
    )
    files['Light.ufo/glyphs/contents.plist'] = listing(['A', 'B', 'D'])
    const t = await start(files)
    await t.setWidth('C', 'Bold', 222)
    expect(await t.changesOf(await t.send())).toEqual([
      'Bold.ufo/glyphs/C.glif',
    ])
    await t.setWidth('C', 'Bold', 333)
    expect(await t.changesOf(await t.send())).toEqual([
      'Bold.ufo/glyphs/C.glif',
    ])
  })

  it('adds no file when nothing tells what the last commit was', async () => {
    const t = await start()
    await t.setProject({ title: 'Renamed' })
    await suspendContentHead(t.worktree, t.base)
    const sent = await t.filesAt(await t.send())
    expect(Object.keys(sent).sort()).toEqual(Object.keys(FILES).sort())
    expect(sent['Mid.ufo/lib.plist']).toBe(FILES['Mid.ufo/lib.plist'])
    expect(sent['Mid.ufo/glyphs/contents.plist']).toBe(
      FILES['Mid.ufo/glyphs/contents.plist']
    )
  })
})

describe('files that were filled in before', () => {
  const files = { ...FILES, ...BORROWED }

  it('are characters of that master after an import', async () => {
    const t = await start(files)
    await t.setProject({ title: 'Renamed' })
    expect(await t.changesOf(await t.send())).toEqual([])
    await suspendContentHead(t.worktree, t.base)
    await t.setProject({ title: 'Again' })
    expect(Object.keys(await t.filesAt(await t.send())).sort()).toEqual(
      Object.keys(files).sort()
    )
  })

  it.each(['known', 'unknown'])(
    'stay when the project does not draw them and the last commit is %s',
    async (state) => {
      const t = await start(files)
      await forgetLayer(t, 'B', 'Mid')
      await t.setWidth('B', 'Light', 111)
      if (state === 'unknown') await suspendContentHead(t.worktree, t.base)
      const sent = await t.filesAt(await t.send())
      expect(sent).toMatchObject(BORROWED)
      expect(sent['Light.ufo/glyphs/B.glif']).toContain('width="111"')
    }
  )

  it('go with their character', async () => {
    const t = await start(files)
    await forgetLayer(t, 'B', 'Mid')
    await removeGlyph(t, 'B')
    expect(
      glifs(await t.filesAt(await t.send())).filter((x) => x.includes('/B'))
    ).toEqual([])
  })
})

const WITHOUT_B = Object.fromEntries(
  ['Light', 'Bold'].flatMap((ufo) => [
    [`${ufo}.ufo/glyphs/B.glif`, null],
    [`${ufo}.ufo/glyphs/contents.plist`, listing(['A', 'C', 'D'])],
    [`${ufo}.ufo/bg/B.glif`, null],
    [`${ufo}.ufo/bg/contents.plist`, listing(['A'])],
  ])
)

it('takes a character away that upstream deleted wherever it was', async () => {
  const t = await start()
  heads.set('owner/repo:main', await t.commit(WITHOUT_B, t.base))
  await t.pull()
  expect([...(await t.glyphs()).keys()]).toEqual(['A', 'C', 'D'])
})

it.each(['', 'that older versions thought to be everywhere'])(
  'leaves a character behind when switching to a version without it %s',
  async (isListed) => {
    const t = await start()
    if (isListed) {
      const { sourceData } = (await loadKumikoProjectRecord(t.id))!
      const ufo = sourceData!.ufo!
      const ufos = ufo.ufos!.map((source) => ({
        ...source,
        contents: { ...source.contents, B: 'B.glif', C: 'C.glif' },
      }))
      await saveKumikoProjectRecord({
        ...(await loadKumikoProjectRecord(t.id))!,
        sourceData: { ...sourceData, ufo: { ...ufo, ufos } },
      })
    }
    heads.set('owner/repo:other', await t.commit(WITHOUT_B, t.base))
    await t.switchTo('other', false)
    expect([...(await t.glyphs()).keys()]).toEqual(['A', 'C', 'D'])
  }
)

describe('an export', () => {
  it('has the files that were imported, no more', async () => {
    const t = await start()
    const files = await exported(t.id)
    expect(glifs(files)).toEqual(glifs(FILES))
    for (const dir of ['glyphs', 'bg']) {
      const path = `Mid.ufo/${dir}/contents.plist`
      expect(parseXmlPlist(files[path]!)).toEqual(parseXmlPlist(FILES[path]!))
    }
    expect(files['Mid.ufo/lib.plist']).toContain('<string>C</string>')
  })

  const withoutUfos = async (sources: object) => {
    const t = await start()
    await t.setProject({ sourceData: null, sourceFormat: null, sources })
    return t
  }

  it('keeps the outlines of a first master that no source names', async () => {
    const t = await withoutUfos({
      default: { id: 'default', name: 'Regular', location: { Weight: 100 } },
      Bold: { id: 'Bold', name: 'Bold', location: { Weight: 700 } },
    })
    const files = await exported(t.id)
    expect(glifs(files)).toEqual(
      ['Bold', 'Regular'].flatMap((ufo) =>
        NAMES.map((name) => `${ufo}.ufo/glyphs/${name}.glif`)
      )
    )
    expect(files['Regular.ufo/glyphs/A.glif']).toContain('width="500"')
  })

  it('leaves no character out whose layer belongs to no master', async () => {
    const t = await withoutUfos({
      Light: { id: 'Light', name: 'Light', location: { Weight: 100 } },
      Bold: { id: 'Bold', name: 'Bold', location: { Weight: 700 } },
    })
    const glyph = (await t.glyphs()).get('A')!
    await saveKumikoGlyphRecord({
      ...glyph,
      layers: { old: { ...glyph.layers.Bold!, associatedMasterId: 'old' } },
      layerOrder: ['old'],
    })
    expect(
      glifs(await exported(t.id)).filter((path) => path.includes('/A'))
    ).toEqual(['Light.ufo/glyphs/A.glif'])
  })
})
