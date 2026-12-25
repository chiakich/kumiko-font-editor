import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseDesignspace } from '@/lib/fontFormats/designspace'
import {
  deleteKumikoGlyphRecordBatch,
  loadKumikoProjectRecord,
  makeKumikoGlyphKey,
  patchKumikoProjectData,
  saveKumikoGlyphRecord,
  saveKumikoProjectRecord,
} from '@/lib/project/kumikoProjectPersistence'
import type { KumikoGlyphRecord } from '@/lib/project/kumikoProjectTypes'
import { heads, resetRemote } from './fakeRemote'

vi.mock('@/lib/git/remote', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/git/remote')>()),
  ...(await import('./fakeRemote')),
}))

const { BASE, MASTERS, fileMap, glif, lib, setup } =
  await import('./multiMasterHarness')
const { listing } = await import('./collaborationHarness')

beforeEach(resetRemote)

type Project = Awaited<ReturnType<typeof setup>>
type Files = Record<string, string>

const rule = (
  name: string,
  limits: string,
  substitutions: Record<string, string>
) =>
  `<rule name="${name}"><conditionset><condition name="Weight" ${limits}/></conditionset>${Object.entries(
    substitutions
  )
    .map(([from, to]) => `<sub name="${from}" with="${to}"/>`)
    .join('')}</rule>`

// Substitutes by name, with their file and the width in each master.
const makeRepo = (
  substitutes: Record<string, [string, number, number]>,
  rules: string[]
): Files => {
  const files: Files = {
    ...BASE,
    'Font.designspace': BASE['Font.designspace']!.replace(
      '<sources>',
      `<rules>${rules.join('')}</rules><sources>`
    ),
  }
  MASTERS.forEach((ufo, master) => {
    const names: Files = { A: 'A.glif', B: 'B.glif', C: 'C.glif', D: 'D.glif' }
    for (const [name, [file, ...widths]] of Object.entries(substitutes)) {
      names[name] = file
      files[`${ufo}/glyphs/${file}`] = glif(name, widths[master]!)
    }
    files[`${ufo}/glyphs/contents.plist`] = fileMap(names)
  })
  return files
}

const ONE = makeRepo({ 'A.bracket.x': ['A_.bracket.x.glif', 111, 511] }, [
  rule('A.x', 'minimum="600"', { A: 'A.bracket.x' }),
])
const OVERLAP = makeRepo(
  {
    'A.bracket.x': ['A_.bracket.x.glif', 111, 121],
    'A.bracket.y': ['A_.bracket.y.glif', 222, 232],
  },
  [
    rule('A.x', 'minimum="200" maximum="500"', { A: 'A.bracket.x' }),
    rule('A.y', 'minimum="400" maximum="650"', { A: 'A.bracket.y' }),
  ]
)
const FOREIGN = makeRepo(
  {
    'A.rvrn': ['A_.rvrn.glif', 111, 511],
    'B.rvrn': ['B_.rvrn.glif', 112, 512],
  },
  [rule('fold', 'minimum="600"', { A: 'A.rvrn', B: 'B.rvrn' })]
)
const SUBSTITUTE = 'glyphs/A_.bracket.x.glif'

const changedPaths = (before: Files, after: Files) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((path) => before[path] !== after[path])
    .sort()

const widthOf = (text: string | undefined) =>
  Number(/advance width="(\d+)"/.exec(text ?? '')?.[1])

const sendFiles = async (project: Project, excludePaths?: string[]) =>
  project.filesAt(await project.send(excludePaths))

const saveEdited = async (
  project: Project,
  edit: (glyph: KumikoGlyphRecord) => void
) => {
  const glyph = structuredClone((await project.glyphs()).get('A')!)
  edit(glyph)
  await saveKumikoGlyphRecord({
    ...glyph,
    updatedAt: glyph.updatedAt + 1,
    syncDirty: 1,
  })
}

const removeLayer = (glyph: KumikoGlyphRecord, id: string) => {
  expect(glyph.layers[id]).toBeDefined()
  delete glyph.layers[id]
  glyph.layerOrder = glyph.layerOrder.filter((item) => item !== id)
}

const bracketsOf = async (project: Project) => {
  const { layers } = (await project.glyphs()).get('A')!
  return Object.values(layers)
    .filter(({ type }) => type === 'bracket')
    .map(({ associatedMasterId, metrics, bracketAxisRules }) => [
      associatedMasterId,
      metrics.width,
      bracketAxisRules,
    ])
    .sort()
}

// Every name in the rules has a file in every master, and the other way round.
const expectComplete = (files: Files) => {
  const { rules = [] } = parseDesignspace(files['Font.designspace']!)
  const targets = new Set(
    rules.flatMap(({ substitutions }) => substitutions.map((item) => item.with))
  )
  for (const ufo of MASTERS) {
    const names = Object.entries(files).flatMap(([path, text]) =>
      path.startsWith(`${ufo}/glyphs/`) && path.endsWith('.glif')
        ? [/<glyph name="([^"]+)"/.exec(text)![1]!]
        : []
    )
    expect(new Set(names)).toEqual(new Set(['A', 'B', 'C', 'D', ...targets]))
    for (const name of names) {
      expect(files[`${ufo}/glyphs/contents.plist`]).toContain(
        `<key>${name}</key>`
      )
    }
  }
  return [...targets].sort()
}

describe('a project that an older version imported', () => {
  const setupOlder = async (id: string, files: Files) => {
    const project = await setup(id, {}, files)
    const glyph = structuredClone((await project.glyphs()).get('A')!)
    for (const layer of Object.values(glyph.layers)) {
      if (layer.type !== 'bracket') continue
      if (layer.associatedMasterId === 'Bold') {
        removeLayer(glyph, layer.id)
      } else {
        delete layer.sourceData!.ufo!.glyphName
      }
    }
    await saveKumikoGlyphRecord(glyph)
    return project
  }

  it.each([
    ['its own', ONE, 'A_.bracket.x.glif'],
    ['a foreign', FOREIGN, 'A_.rvrn.glif'],
  ])(
    'leaves %s substitute alone where it knows no layer',
    async (name, repo, file) => {
      const project = await setupOlder(`older ${name}`, repo)
      expect(changedPaths(repo, await sendFiles(project))).toEqual([])
      await project.setWidth('A', 'Light', 510)
      const sent = await sendFiles(project)
      expect(sent[`Bold.ufo/glyphs/${file}`]).toBe(
        repo[`Bold.ufo/glyphs/${file}`]
      )
      expect(widthOf(sent[`Light.ufo/glyphs/${file}`])).toBe(111)
      expect(sent['Font.designspace']).toBe(repo['Font.designspace'])
      expectComplete(sent)
      await project.setWidth('A', 'Light', 520)
      expect(changedPaths(sent, await sendFiles(project))).toEqual([
        'Light.ufo/glyphs/A.glif',
      ])
    }
  )

  it('still knows after a pull that other masters may be missing', async () => {
    const project = await setupOlder('older pull', ONE)
    const text = glif('A.bracket.x', 113)
    heads.set(
      'owner/repo:main',
      await project.commit({ [`Light.ufo/${SUBSTITUTE}`]: text }, project.base)
    )
    await project.pull()
    await project.setWidth('A', 'Light', 510)
    const sent = await sendFiles(project)
    expect(widthOf(sent[`Light.ufo/${SUBSTITUTE}`])).toBe(113)
    expect(sent[`Bold.ufo/${SUBSTITUTE}`]).toBe(ONE[`Bold.ufo/${SUBSTITUTE}`])
  })
})

describe('rules and substitutes', () => {
  it('stay as they are when only font settings change', async () => {
    const project = await setup('settings', {}, OVERLAP)
    await saveKumikoProjectRecord({
      ...(await loadKumikoProjectRecord('settings'))!,
      unitsPerEm: 2000,
      syncDirty: 1,
    })
    const sent = await sendFiles(project)
    expect(changedPaths(OVERLAP, sent)).toEqual([
      'Bold.ufo/fontinfo.plist',
      'Light.ufo/fontinfo.plist',
    ])
    expectComplete(sent)
  })

  it('are sent together when only the glyph changes', async () => {
    const project = await setup('glyph', {}, OVERLAP)
    await project.setWidth('A', 'Light', 510)
    const sent = await sendFiles(project)
    expect(expectComplete(sent)).toEqual([
      'A.bracket.x',
      'A.bracket.x.y',
      'A.bracket.y',
    ])
    expect(changedPaths(sent, await sendFiles(project))).toEqual([])
  })

  it('are held back together', async () => {
    const project = await setup('held back', {}, OVERLAP)
    await project.setWidth('A', 'Light', 510)
    const sent = await sendFiles(project, ['Font.designspace'])
    expect(changedPaths(OVERLAP, sent)).toEqual([])
    expectComplete(await sendFiles(project))
  })

  it('keep their names when masters stop to match', async () => {
    const project = await setup('incompatible', {}, ONE)
    await saveEdited(project, ({ layers }) => {
      const { nodes } = layers.x!.paths[0]!
      nodes.push({ ...nodes[0]!, id: 'more', x: 5, y: 400 })
    })
    const sent = await sendFiles(project)
    expect(expectComplete(sent)).toEqual(['A.bracket.x'])
    expect(widthOf(sent[`Bold.ufo/${SUBSTITUTE}`])).toBe(511)
    expect(sent['Font.designspace']).toBe(ONE['Font.designspace'])
  })

  it('lose what no layer needs any more', async () => {
    const project = await setup('removed', {}, ONE)
    await saveEdited(project, (glyph) => removeLayer(glyph, 'x'))
    const half = await sendFiles(project)
    expect(expectComplete(half)).toEqual(['A.bracket.x'])
    expect(widthOf(half[`Light.ufo/${SUBSTITUTE}`])).toBe(500)
    expect(widthOf(half[`Bold.ufo/${SUBSTITUTE}`])).toBe(511)

    await saveEdited(project, (glyph) => {
      for (const { id, type } of Object.values(glyph.layers)) {
        if (type === 'bracket') removeLayer(glyph, id)
      }
    })
    const none = await sendFiles(project)
    expect(expectComplete(none)).toEqual([])
    expect(none['Light.ufo/glyphs/A.glif']).toBeDefined()
  })
})

describe('the vertical metrics of a substitute', () => {
  const vertical = (width: number, height: string, origin: number) =>
    glif('A.bracket.x', width)
      .replace('/>', `${height}/>`)
      .replace(
        '</glyph>',
        `<lib><dict><key>public.verticalOrigin</key><integer>${origin}</integer></dict></lib></glyph>`
      )
  const PATH = `Light.ufo/${SUBSTITUTE}`

  it('are those of the pulled file, also without a height', async () => {
    const repo = { ...ONE, [PATH]: vertical(111, ' height="1100"', 800) }
    const project = await setup('vertical', {}, repo)
    await saveEdited(project, ({ layers }) => {
      layers.x!.verticalMetrics = { height: 1100, origin: 790 }
    })
    const head = await project.send()
    const pulled = vertical(111, '', 650)
    heads.set('owner/repo:main', await project.commit({ [PATH]: pulled }, head))
    await project.pull()
    expect((await project.glyphs()).get('A')!.layers.x!.verticalMetrics).toBe(
      undefined
    )
    await saveEdited(project, ({ layers }) => {
      layers.x!.metrics.width = 119
    })
    const sent = (await sendFiles(project))[PATH]!
    expect(widthOf(sent)).toBe(119)
    expect(sent).not.toContain('height=')
    expect(sent).toMatch(/public\.verticalOrigin<\/key>\s*<(integer|real)>650</)
  })
})

describe('a glyph with substitutes', () => {
  it('takes them along when it is deleted', async () => {
    const project = await setup('deleted', {}, ONE)
    const stored = (await loadKumikoProjectRecord('deleted'))!
    await patchKumikoProjectData({
      projectId: 'deleted',
      updateProject: () => ({
        ...stored,
        glyphOrder: stored.glyphOrder.filter((name) => name !== 'A'),
        syncDirty: 1,
      }),
      glyphKeysToDelete: [makeKumikoGlyphKey('deleted', 'A')],
    })
    const sent = await sendFiles(project)
    expect(
      Object.keys(sent).filter((path) => path.includes('glyphs/A'))
    ).toEqual([])
    expect(parseDesignspace(sent['Font.designspace']!).rules ?? []).toEqual([])
  })

  it('shares them with a copy until one is drawn differently', async () => {
    const project = await setup('copied', {}, ONE)
    const stored = (await loadKumikoProjectRecord('copied'))!
    const copy = structuredClone((await project.glyphs()).get('A')!)
    await patchKumikoProjectData({
      projectId: 'copied',
      updateProject: () => ({
        ...stored,
        glyphOrder: [...stored.glyphOrder, 'E'],
        syncDirty: 1,
      }),
      glyphsToSave: [{ ...copy, glyphId: 'E', name: 'E', syncDirty: 1 }],
    })
    const rulesIn = (files: Files) =>
      parseDesignspace(files['Font.designspace']!).rules!.flatMap(
        ({ substitutions }) =>
          substitutions.map((item) => [item.name, item.with])
      )
    const first = await sendFiles(project)
    expect(rulesIn(first)).toEqual([
      ['A', 'A.bracket.x'],
      ['E', 'A.bracket.x'],
    ])

    await saveEdited(project, ({ layers }) => {
      layers.x!.metrics.width = 119
    })
    const second = await sendFiles(project)
    expect(rulesIn(second)).toEqual([
      ['E', 'A.bracket.x'],
      ['A', 'A.bracket.x.2'],
    ])
    expect(widthOf(second[`Light.ufo/${SUBSTITUTE}`])).toBe(111)
    expect(
      Object.values(second).filter(
        (text) =>
          text.includes('<glyph name="A.bracket.x.2"') && widthOf(text) === 119
      )
    ).toHaveLength(1)
  })
})

describe('files of substitutes', () => {
  it('never become the file of their glyph', async () => {
    const project = await setup('own file', {}, ONE)
    await project.setWidth('A', 'Light', 510)
    const first = await sendFiles(project)
    const { ufos } = (await loadKumikoProjectRecord('own file'))!.sourceData!
      .ufo!
    expect(ufos!.map(({ contents }) => contents.A)).toEqual([
      'A.glif',
      'A.glif',
    ])
    await project.setWidth('A', 'Light', 520)
    expect(changedPaths(first, await sendFiles(project))).toEqual([
      'Light.ufo/glyphs/A.glif',
    ])
  })

  it('are told apart again in projects that mixed them up', async () => {
    const project = await setup('mixed up', {}, ONE)
    const stored = (await loadKumikoProjectRecord('mixed up'))!
    for (const { contents } of stored.sourceData!.ufo!.ufos!) {
      contents.A = 'A_.bracket.x.glif'
      delete contents['A.bracket.x']
    }
    await saveKumikoProjectRecord(stored)
    expect(changedPaths(ONE, await sendFiles(project))).toEqual([])
    await project.setWidth('A', 'Light', 510)
    const sent = await sendFiles(project)
    expect(expectComplete(sent)).toEqual(['A.bracket.x'])
    expect(widthOf(sent['Light.ufo/glyphs/A.glif'])).toBe(510)
    expect(widthOf(sent[`Light.ufo/${SUBSTITUTE}`])).toBe(111)
  })

  it('are told apart again where the rules know another name', async () => {
    const orphaned = {
      ...ONE,
      'Font.designspace': ONE['Font.designspace']!.replace(
        'with="A.bracket.x"',
        'with="A.rvrn"'
      ),
    }
    const project = await setup('orphaned', {}, orphaned)
    const stored = (await loadKumikoProjectRecord('orphaned'))!
    for (const { contents } of stored.sourceData!.ufo!.ufos!) {
      contents.A = 'A_.bracket.x.glif'
      delete contents['A.bracket.x']
    }
    await saveKumikoProjectRecord(stored)
    const { layers } = (
      await setup('source', {}, ONE).then((source) => source.glyphs())
    ).get('A')!
    const { sourceData, ...layer } = Object.values(layers).find(
      ({ type }) => type === 'bracket'
    )!
    const ufo = { ...(sourceData!.ufo as Record<string, unknown>) }
    delete ufo.glyphName
    await deleteKumikoGlyphRecordBatch([
      makeKumikoGlyphKey('orphaned', 'A.bracket.x'),
    ])
    await saveEdited(project, (glyph) => {
      glyph.syncDirty = 0
      glyph.layers.x = {
        ...layer,
        id: 'x',
        sourceData: { ufo: { ...ufo, fileName: 'A_.rvrn.glif' } },
      }
      glyph.layerOrder.push('x')
    })

    await project.setWidth('A', 'Light', 510)
    const sent = await sendFiles(project)
    expectComplete(sent)
    expect(widthOf(sent['Light.ufo/glyphs/A.glif'])).toBe(510)
    expect(widthOf(sent[`Light.ufo/${SUBSTITUTE}`])).toBe(111)
    await project.setWidth('A', 'Light', 520)
    expect(changedPaths(sent, await sendFiles(project))).toEqual([
      'Light.ufo/glyphs/A.glif',
    ])
  })

  it.each(['A.bracket.x', 'A.alt'])(
    'are no glyphs when the glyph order lists them as %s',
    async (name) => {
      const file = `${name.replace('A', 'A_')}.glif`
      const files = makeRepo({ [name]: [file, 111, 511] }, [
        rule('A.x', 'minimum="600"', { A: name }),
      ])
      for (const ufo of MASTERS) {
        files[`${ufo}/lib.plist`] = lib(['A', name, 'B', 'C', 'D'])
      }
      const project = await setup(`listed ${name}`, {}, files)
      const changed = Object.fromEntries(
        MASTERS.map((ufo, master) => [
          `${ufo}/glyphs/${file}`,
          glif(name, 150 + master),
        ])
      )
      const pulled = await project.commit(changed, project.base)
      heads.set('owner/repo:main', pulled)
      await project.pull()
      expect([...(await project.glyphs()).keys()]).toEqual(['A', 'B', 'C', 'D'])
      expect((await bracketsOf(project)).map(([, width]) => width)).toEqual([
        151, 150,
      ])

      await project.setWidth('A', 'Light', 510)
      const sent = await sendFiles(project)
      expect(sent['Font.designspace']).toBe(files['Font.designspace'])
      expect(new Set(Object.keys(sent))).toEqual(new Set(Object.keys(files)))
      expect(
        MASTERS.map((ufo) => widthOf(sent[`${ufo}/glyphs/${file}`]))
      ).toEqual([150, 151])
    }
  )

  it('take their layers along when listed ones are gone upstream', async () => {
    const files = { ...ONE }
    for (const ufo of MASTERS) {
      files[`${ufo}/lib.plist`] = lib(['A', 'A.bracket.x', 'B', 'C', 'D'])
    }
    const project = await setup('listed gone', {}, files)
    const gone = MASTERS.map((ufo) => [`${ufo}/${SUBSTITUTE}`, null])
    heads.set(
      'owner/repo:main',
      await project.commit(
        { ...BASE, ...Object.fromEntries(gone) },
        project.base
      )
    )
    await project.pull()
    expect(await bracketsOf(project)).toEqual([])
    await project.setWidth('A', 'Light', 530)
    const sent = await sendFiles(project)
    expect(expectComplete(sent)).toEqual([])
  })

  it('are asked about when upstream drops those of a glyph edited here', async () => {
    const project = await setup('dropped', {}, ONE)
    // Written by Kumiko once, the files of the alternates stay the same.
    await project.setWidth('A', 'Light', 509)
    const merged = await project.send()
    heads.set('owner/repo:main', merged)
    await project.pull({})
    await project.setWidth('A', 'Light', 510)
    const gone = MASTERS.map((ufo) => [`${ufo}/${SUBSTITUTE}`, null])
    heads.set(
      'owner/repo:main',
      await project.commit({ ...BASE, ...Object.fromEntries(gone) }, merged)
    )
    expect((await project.pull({})).remainingConflicts).toBeGreaterThan(0)
    expect(await bracketsOf(project)).toHaveLength(2)
  })

  it('stay as they are for another glyph when one replaces them again', async () => {
    const files = makeRepo(
      { 's.alt': ['s.alt.glif', 111, 211], 'A.z': ['A_.z.glif', 311, 411] },
      [
        rule('shared', 'minimum="300"', { A: 's.alt', B: 's.alt' }),
        rule('A.z', 'minimum="600"', { A: 'A.z' }),
      ]
    )
    const project = await setup('replaced again', {}, files)
    await project.setWidth('A', 'Light', 510)
    const first = await sendFiles(project)
    expectComplete(first)
    const uses = parseDesignspace(first['Font.designspace']!).rules!.flatMap(
      ({ substitutions }) =>
        substitutions.map((item) => `${item.name} ${item.with}`)
    )
    expect(uses).toContain('B s.alt')
    expect(uses.filter((use) => use.startsWith('s.alt '))).toEqual([])
    expect(widthOf(first['Bold.ufo/glyphs/s.alt.glif'])).toBe(211)

    await project.setWidth('A', 'Light', 520)
    expect(changedPaths(first, await sendFiles(project))).toEqual([
      'Light.ufo/glyphs/A.glif',
    ])
  })

  it('survive when other tools made them', async () => {
    const project = await setup('foreign', {}, FOREIGN)
    expect(changedPaths(FOREIGN, await sendFiles(project))).toEqual([])
    await project.setWidth('A', 'Light', 510)
    const sent = await sendFiles(project)
    expect(expectComplete(sent)).toEqual(['A.rvrn', 'B.rvrn'])
    expect(sent['Font.designspace']).toBe(FOREIGN['Font.designspace'])
  })

  it('are pulled into the layers of their glyph', async () => {
    const project = await setup('pulled', {}, ONE)
    await project.setWidth('A', 'Light', 510)
    const sha = await project.send()
    heads.set(
      'owner/repo:main',
      await project.commit(
        {
          [`Light.ufo/${SUBSTITUTE}`]: glif('A.bracket.x', 113),
          [`Bold.ufo/${SUBSTITUTE}`]: glif('A.bracket.x', 513),
        },
        sha
      )
    )
    await project.pull()
    expect([...(await project.glyphs()).keys()].sort()).toEqual([
      'A',
      'B',
      'C',
      'D',
    ])
    expect((await project.glyphs()).get('A')!.layers.Light!.metrics.width).toBe(
      510
    )
    expect(await bracketsOf(project)).toEqual([
      ['Bold', 513, { Weight: { min: 600 } }],
      ['Light', 113, { Weight: { min: 600 } }],
    ])
  })

  it('stay with their glyph when upstream files them elsewhere', async () => {
    const project = await setup('moved', {}, ONE)
    const files = {
      ...ONE,
      ...Object.fromEntries(
        MASTERS.flatMap((ufo) => [
          [`${ufo}/glyphs/A_alt.glif`, ONE[`${ufo}/${SUBSTITUTE}`]!],
          [
            `${ufo}/glyphs/contents.plist`,
            ONE[`${ufo}/glyphs/contents.plist`]!.replace(
              'A_.bracket.x.glif',
              'A_alt.glif'
            ),
          ],
        ])
      ),
    }
    const sha = await project.commit(
      {
        ...files,
        ...Object.fromEntries(
          MASTERS.map((ufo) => [`${ufo}/${SUBSTITUTE}`, null])
        ),
      },
      project.base
    )
    heads.set('owner/repo:main', sha)
    const before = await bracketsOf(project)
    await project.pull()
    expect(await bracketsOf(project)).toEqual(before)
    const pulled = await project.filesAt(sha)
    expect(changedPaths(pulled, await sendFiles(project))).toEqual([])
  })

  it('arrive with a glyph that upstream added', async () => {
    const project = await setup('arrived', {}, ONE)
    const files = { ...ONE }
    files['Font.designspace'] = ONE['Font.designspace']!.replace(
      '</rules>',
      `${rule('E.x', 'minimum="500"', { E: 'E.alt' })}</rules>`
    )
    MASTERS.forEach((ufo, master) => {
      files[`${ufo}/glyphs/E.glif`] = glif('E', 600 + master)
      files[`${ufo}/glyphs/E_.alt.glif`] = glif('E.alt', 300 + master)
      files[`${ufo}/glyphs/contents.plist`] = ONE[
        `${ufo}/glyphs/contents.plist`
      ]!.replace(
        '</dict>',
        '<key>E</key><string>E.glif</string><key>E.alt</key><string>E_.alt.glif</string></dict>'
      )
    })
    const sha = await project.commit(files, project.base)
    heads.set('owner/repo:main', sha)
    await project.pull()
    const glyphs = await project.glyphs()
    expect([...glyphs.keys()].sort()).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(
      Object.values(glyphs.get('E')!.layers).map(({ type, metrics }) => [
        type,
        metrics.width,
      ])
    ).toEqual(
      expect.arrayContaining([
        ['bracket', 300],
        ['bracket', 301],
      ])
    )
    await project.setWidth('E', 'Light', 610)
    const sent = await sendFiles(project)
    expect(sent['Font.designspace']).toBe(files['Font.designspace'])
    expect(
      changedPaths(files, sent).filter((path) => path.includes('E_.alt'))
    ).toEqual(['Bold.ufo/glyphs/E_.alt.glif', 'Light.ufo/glyphs/E_.alt.glif'])
    expect(widthOf(sent['Light.ufo/glyphs/E_.alt.glif'])).toBe(300)
    expect(widthOf(sent['Bold.ufo/glyphs/E_.alt.glif'])).toBe(301)
  })

  it('stay in the repo when upstream only drops their rule', async () => {
    const project = await setup('rule dropped', {}, FOREIGN)
    const sha = await project.commit(
      { 'Font.designspace': BASE['Font.designspace']! },
      project.base
    )
    heads.set('owner/repo:main', sha)
    await project.pull()
    expect(await bracketsOf(project)).toEqual([])
    await project.setWidth('A', 'Light', 510)
    const pulled = await project.filesAt(sha)
    const changed = changedPaths(pulled, await sendFiles(project))
    expect(changed.filter((path) => path.includes('rvrn'))).toEqual([])
  })

  it('take their layers along when they are gone upstream', async () => {
    const project = await setup('gone', {}, ONE)
    heads.set(
      'owner/repo:main',
      await project.commit(
        {
          'Font.designspace': BASE['Font.designspace']!,
          ...Object.fromEntries(
            MASTERS.flatMap((ufo) => [
              [`${ufo}/${SUBSTITUTE}`, null],
              [`${ufo}/glyphs/contents.plist`, listing(['A', 'B', 'C', 'D'])],
            ])
          ),
        },
        project.base
      )
    )
    await project.pull()
    expect((await project.glyphs()).get('A')!.layers.Light!.metrics.width).toBe(
      500
    )
    expect(await bracketsOf(project)).toEqual([])
  })

  it('update the layer drawn in Kumiko that they were made from', async () => {
    const project = await setup('drawn', {})
    await saveEdited(project, (glyph) => {
      for (const [id, master] of [
        ['own', 'Light'],
        ['other', 'Bold'],
      ] as const) {
        glyph.layers[id] = {
          ...structuredClone(glyph.layers[master]!),
          id,
          name: id,
          type: 'bracket',
          associatedMasterId: master,
          bracketAxisRules: { Weight: { min: 600 } },
          sourceData: undefined,
        }
        glyph.layerOrder.push(id)
      }
    })
    const sha = await project.send()
    const sent = await project.filesAt(sha)
    expect(expectComplete(sent)).toEqual(['A.bracket.own'])
    const path = Object.keys(sent).find(
      (item) => item.startsWith('Bold.ufo/') && item.includes('own')
    )!
    heads.set(
      'owner/repo:main',
      await project.commit({ [path]: glif('A.bracket.own', 555) }, sha)
    )
    await project.pull()
    expect(await bracketsOf(project)).toEqual([
      ['Bold', 555, { Weight: { min: 600 } }],
      ['Light', 500, { Weight: { min: 600 } }],
    ])
  })

  it.each(['Light', 'Bold', 'both'])(
    'are still sent when a pull changes the outline (%s)',
    async (changed) => {
      // Written the way Kumiko does, so that only a change is one.
      const inOneStyle = (text: string) =>
        text.replace(
          "<?xml version='1.0' encoding='UTF-8'?>",
          '<?xml version="1.0" encoding="UTF-8"?>'
        )
      const project = await setup(
        `limits ${changed}`,
        {},
        Object.fromEntries(
          Object.entries(ONE).map(([path, text]) => [path, inOneStyle(text)])
        )
      )
      if (changed === 'both') {
        await project.setWidth('A', 'Light', 555)
        await project.send()
      }
      await saveEdited(project, (glyph) => {
        for (const layer of Object.values(glyph.layers)) {
          if (layer.type === 'bracket') {
            layer.bracketAxisRules = { Weight: { min: 650 } }
          }
        }
      })
      const path = `${changed === 'Bold' ? 'Bold' : 'Light'}.ufo/glyphs/A.glif`
      heads.set(
        'owner/repo:main',
        await project.commit({ [path]: glif('A', 444) }, project.base)
      )
      await project.pull({ [path]: 'keepLocal' })
      const { layers, syncDirty } = (await project.glyphs()).get('A')!
      expect(syncDirty).toBe(1)
      expect([layers.Light, layers.Bold].map((l) => l!.metrics.width)).toEqual(
        { Light: [444, 600], Bold: [500, 444], both: [555, 600] }[changed]
      )
      const sent = await sendFiles(project)
      expect(sent['Font.designspace']).toContain('minimum="650"')
      expectComplete(sent)
      expect((await project.glyphs()).get('A')!.syncDirty).toBe(0)
    }
  )

  it.each([true, false])(
    'follow a switch of branches (all glyphs read: %s)',
    async (isFull) => {
      const project = await setup(
        `switch ${isFull}`,
        { [`Bold.ufo/${SUBSTITUTE}`]: glif('A.bracket.x', 555) },
        ONE
      )
      const before = await bracketsOf(project)
      await project.switchTo('other', isFull)
      expect(await bracketsOf(project)).toEqual([
        ['Bold', 555, { Weight: { min: 600 } }],
        ['Light', 111, { Weight: { min: 600 } }],
      ])
      await project.switchTo('main', isFull)
      expect(await bracketsOf(project)).toEqual(before)
      expect([...(await project.glyphs()).keys()].sort()).toEqual([
        'A',
        'B',
        'C',
        'D',
      ])
    }
  )
})
