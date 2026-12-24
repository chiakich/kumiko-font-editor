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
import { heads, pushBranch, resetRemote } from './fakeRemote'

vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))

const { BASE, NAMES, glif, setup } = await import('./multiMasterHarness')
const { listing } = await import('./collaborationHarness')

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
const merge = (
  project: Project,
  sha: string,
  resolutions?: Parameters<Project['pull']>[0]
) => {
  heads.set('owner/repo:main', sha)
  return project.pull(resolutions)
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
  expect(Object.keys(next).filter((p) => p.startsWith('Black'))).toEqual([])
  expect(
    changedPaths(sent, next).filter((p) => !p.startsWith('Black'))
  ).toEqual([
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

it.each([true, false])(
  'does not bring back a glyph that upstream deletes (sent: %s)',
  async (isSent) => {
    const id = `gone ${isSent}`
    const project = await start(id)
    if (isSent) await project.send()
    await merge(
      project,
      await project.commit(
        Object.fromEntries(
          ['Light', 'Bold'].flatMap((name) => [
            [`${name}.ufo/glyphs/C.glif`, null],
            [
              `${name}.ufo/glyphs/contents.plist`,
              listing(NAMES.filter((glyph) => glyph !== 'C')),
            ],
          ])
        ),
        project.base
      ),
      {
        'Light.ufo/glyphs/C.glif': 'takeRemote',
        'Bold.ufo/glyphs/C.glif': 'takeRemote',
        'Black.ufo/glyphs/C.glif': 'takeRemote',
      }
    )
    expect((await project.glyphs()).has('C')).toBe(false)
    await project.setWidth('A', 'source-black', 998)
    const sent = await project.filesAt(await project.send())
    expect(Object.keys(sent).filter((path) => /C\.glif/.test(path))).toEqual([])
  }
)

it.each([
  ['lib.plist', ['Black.ufo/lib.plist']],
  ['its glyphs', NAMES.map((name) => `Black.ufo/glyphs/${name}.glif`)],
  ['the designspace', ['Font.designspace']],
])('is listed once when %s is sent later', async (name, excluded) => {
  const project = await start(`later ${name}`)
  await project.send(excluded)
  for (const width of [997, 998]) {
    await project.setWidth('A', 'source-black', width)
    const sent = await project.filesAt(await project.send())
    expect(sent['Black.ufo/lib.plist']).toBeDefined()
    expect(sourceNames(sent['Font.designspace'])).toEqual([
      'Light',
      'Bold',
      'Black',
    ])
  }
})

it('keeps the file it was sent to when it is renamed meanwhile', async () => {
  const project = await start('renamed')
  const push = pushBranch.getMockImplementation()!
  pushBranch.mockImplementationOnce(async (input) => {
    const { sources } = (await loadKumikoProjectRecord('renamed'))!
    await setRecord('renamed', {
      updatedAt: 99,
      sources: {
        ...sources,
        'source-black': { ...sources!['source-black'], name: 'Heavy' },
      },
    })
    return push(input)
  })
  await project.send()
  await project.setWidth('A', 'source-black', 998)
  const sent = await project.filesAt(await project.send())
  expect(widthOf(sent['Black.ufo/glyphs/A.glif'])).toBe('998')
  expect(sent['Heavy.ufo/lib.plist']).toBeUndefined()
  expect(sourceNames(sent['Font.designspace'])).toEqual([
    'Light',
    'Bold',
    'Black',
  ])
})

it.each([
  [
    'masters',
    Object.fromEntries(
      Object.entries(BASE).map(([path, text]) => [
        path,
        text
          .replace('name="Light"', 'name="source-light"')
          .replace('name="Bold"', 'name="source-bold"'),
      ])
    ),
    'source-light',
    'Light.ufo',
  ],
  [
    'files',
    Object.fromEntries(
      Object.entries(BASE).map(([path, text]) => [
        path.replace(/^(Light|Bold)/, 'source-$1'),
        text.replace(/filename="/g, 'filename="source-'),
      ])
    ),
    'Light',
    'source-Light.ufo',
  ],
  [
    'a single file',
    Object.fromEntries(
      Object.entries(only('Light.ufo')).map(([path, text]) => [
        `source-${path}`,
        text,
      ])
    ),
    'source-Light.ufo',
    'source-Light.ufo',
  ],
])('is not taken for %s named like one', async (name, files, layer, ufo) => {
  const project = await setup(`named ${name}`, {}, files)
  await project.setWidth('A', layer, 510)
  const sent = await project.filesAt(await project.send())
  expect(changedPaths(files, sent)).toEqual([`${ufo}/glyphs/A.glif`])
})

it('leaves imported brace files in place', async () => {
  const files = {
    ...BASE,
    ...Object.fromEntries(
      Object.entries(only('Light.ufo')).map(([path, text]) => [
        path.replace('Light.ufo', 'Mid.brace.ufo'),
        text,
      ])
    ),
    'Font.designspace': BASE['Font.designspace'].replace(
      '</sources>',
      '<source filename="Mid.brace.ufo" name="Mid"><location><dimension name="Weight" xvalue="400"/></location></source></sources>'
    ),
  }
  const project = await setup('brace', {}, files)
  await merge(
    project,
    await project.commit(
      { 'Mid.brace.ufo/glyphs/B.glif': glif('B', 560) },
      project.base
    )
  )
  expect((await project.glyphs()).get('B')!.layers.Mid.metrics.width).toBe(560)
  await project.setWidth('A', 'Mid', 555)
  const sent = await project.filesAt(await project.send())
  expect(widthOf(sent['Mid.brace.ufo/glyphs/A.glif'])).toBe('555')
})

it('says why a version without it cannot be opened', async () => {
  const project = await start('back')
  await project.send()
  await expect(project.switchTo('other', false)).rejects.toThrow(
    '新增的 master「Black」'
  )
})

const deleteBlack = async (id: string) => {
  const { sources } = (await loadKumikoProjectRecord(id))!
  await setRecord(id, {
    updatedAt: 99,
    sources: Object.fromEntries(
      Object.entries(sources!).filter(([key]) => key !== 'source-black')
    ),
  })
}

describe.each([
  ['a designspace', BASE, ['Light', 'Bold']],
  ['a single UFO', only('Light.ufo'), ['Light.ufo']],
])('a master deleted from %s', (name, files, others) => {
  const isGone = (sent: Record<string, string>) => {
    expect(Object.keys(sent).filter((p) => p.startsWith('Black'))).toEqual([])
    const path = Object.keys(sent).find((p) => p.endsWith('.designspace'))!
    expect(sourceNames(sent[path])).toHaveLength(others.length)
  }

  it('can be added again', async () => {
    const id = `again ${name}`
    const project = await start(id, files)
    await project.send()
    await deleteBlack(id)
    isGone(await project.filesAt(await project.send()))
    await addBlack(id)
    for (const glyph of NAMES) {
      await project.setWidth(glyph, 'source-black', 950)
    }
    for (const glyph of (await project.glyphs()).values()) {
      await saveKumikoGlyphRecord({ ...glyph, syncDirty: 0 })
    }
    const sent = await project.filesAt(await project.send())
    expect(
      NAMES.map((glyph) => widthOf(sent[`Black.ufo/glyphs/${glyph}.glif`]))
    ).toEqual(NAMES.map(() => '950'))
  })

  it('goes with the next send when it was deleted meanwhile', async () => {
    const id = `meanwhile ${name}`
    const project = await start(id, files)
    const push = pushBranch.getMockImplementation()!
    pushBranch.mockImplementationOnce(async (input) => {
      await deleteBlack(id)
      return push(input)
    })
    await project.send()
    isGone(await project.filesAt(await project.send()))
  })

  it('stays whole while the designspace is held back', async () => {
    const id = `held ${name}`
    const project = await start(id, files)
    const sent = await project.filesAt(await project.send())
    const path = Object.keys(sent).find((p) => p.endsWith('.designspace'))!
    await deleteBlack(id)
    const held = await project.filesAt(await project.send([path]))
    expect(held['Black.ufo/lib.plist']).toBeDefined()
    expect(held[path]).toBe(sent[path])
    isGone(await project.filesAt(await project.send()))
  })
})

describe('when others add a master to a single UFO', () => {
  const theirs = {
    ...Object.fromEntries(
      Object.entries(only('Light.ufo')).map(([path, text]) => [
        path.replace('Light.ufo', 'Black.ufo'),
        text,
      ])
    ),
    'Black.ufo/glyphs/A.glif': glif('A', 900),
    'Font.designspace': BASE['Font.designspace'].replaceAll('Bold', 'Black'),
  }

  it('does not write over their designspace', async () => {
    const project = await setup('theirs first', {}, only('Light.ufo'))
    const sha = await project.commit(theirs, project.base)
    await merge(project, sha)
    await project.setWidth('A', 'Light.ufo', 510)
    const sent = await project.filesAt(await project.send())
    expect(sent['Font.designspace']).toBe(theirs['Font.designspace'])
    await addBlack('theirs first')
    await expect(project.send()).rejects.toThrow('請重新匯入')
  })

  it('does not take theirs in while ours is unsent', async () => {
    const project = await start('both', only('Light.ufo'))
    const sha = await project.commit(theirs, project.base)
    await expect(merge(project, sha)).rejects.toThrow('請先送出修改')
    const sent = await project.filesAt(await project.send())
    expect(widthOf(sent['Black.ufo/glyphs/A.glif'])).toBe('999')
  })
})

it('replaces what is left in its folder', async () => {
  const project = await setup('leftover', {}, { ...BASE, 'README.md': 'x' })
  await merge(
    project,
    await project.commit(
      {
        'Black.ufo/glyphs/A.glif': glif('A', 432),
        'Black.ufo/glyphs/Old.glif': glif('Old', 432),
        'Black.ufo/glyphs/contents.plist': listing(['A', 'Old']),
        'Black.ufo2/keep.txt': 'x',
      },
      project.base
    )
  )
  await addBlack('leftover')
  const sent = await project.filesAt(await project.send())
  expect(widthOf(sent['Black.ufo/glyphs/A.glif'])).toBe('500')
  expect(widthOf(sent['Black.ufo/glyphs/B.glif'])).toBe('500')
  expect(sent['Black.ufo/glyphs/Old.glif']).toBeUndefined()
  expect(sent['Black.ufo/glyphs/contents.plist']).not.toContain('Old')
  expect(sent['Black.ufo2/keep.txt']).toBe('x')
  expect(sent['README.md']).toBe('x')
})
