import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toaster } from '@/components/ui/toaster'
import type { FontData, GlyphData } from '@/domain'
import {
  setHistoryView,
  stepHistory as pressAtOnce,
} from '@/features/common/stepHistory'
import i18n from '@/i18n'
import { setKeepsMastersAlike } from '@/lib/preferences/mastersAlikePreference'
import { useStore } from '@/store'
import { readHistoryPlace } from '@/store/history'
import { makeBox, makeMaster } from './shapeCanvas'

vi.mock('paper/dist/paper-core', () => ({ default: {} }))

const CHARACTERS = [...'湘矛淋銘楣魅']

const makeGlyph = (character: string): GlyphData => ({
  id: `g${character}`,
  name: `g${character}`,
  unicodes: [character.codePointAt(0)!.toString(16)],
  activeLayerId: 'light',
  layerOrder: ['light', 'bold'],
  layers: {
    light: makeMaster('light', [makeBox('p', [0, 0, 400, 80])]),
    bold: makeMaster('bold', [makeBox('p', [0, 0, 400, 180])]),
  },
})

const store = () => useStore.getState()
const history = () => useStore.temporal.getState()
const open = (...characters: string[]) => {
  const ids = characters.map((character) => `g${character}`)
  store().setEditorTextState(characters.join(''), ids, 1, 0)
}
const edit = (character: string, x: number) =>
  store().updateNodePositions(`g${character}`, [
    {
      pathId: 'p',
      nodeId: nodesOf(character, store().activeMasterId ?? 'light')[0]!.id,
      newPos: { x, y: 0 },
    },
  ])
const nodesOf = (character: string, layerId = 'light') =>
  store().fontData!.glyphs[`g${character}`]!.layers![layerId]!.paths[0]!.nodes
const xOf = (character: string, layerId = 'light') =>
  nodesOf(character, layerId)[0]!.x

// Long enough after the last press to have read its note.
const stepHistory = (step: 'undo' | 'redo') => {
  vi.advanceTimersByTime(1000)
  pressAtOnce(step)
}

let notes: Array<{ title: string; description?: string; action?: Action }>
type Action = { label: string; onClick: () => void }
const lastNote = () => notes.at(-1)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  await i18n.changeLanguage('zh-TW')
  setKeepsMastersAlike(true)
  notes = []
  vi.spyOn(toaster, 'create').mockImplementation((toast) => {
    notes.push(toast as (typeof notes)[number])
    return String(notes.length)
  })
  store().loadProjectState('p', 'P', {
    glyphs: Object.fromEntries(
      CHARACTERS.map((character) => [`g${character}`, makeGlyph(character)])
    ),
    glyphOrder: CHARACTERS.map((character) => `g${character}`),
    axes: {
      axes: [
        {
          name: 'Weight',
          tag: 'wght',
          label: '',
          minValue: 100,
          defaultValue: 100,
          maxValue: 900,
        },
      ],
    },
    sources: {
      light: { id: 'light', name: 'Light', location: { Weight: 100 } },
      bold: { id: 'bold', name: 'Bold', location: { Weight: 900 } },
    },
  } as unknown as FontData)
  store().setWorkspaceView('editor')
  open('湘')
  history().clear()
})
afterEach(() => {
  store().closeProjectState()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('opens the character of the last step before it undoes that', () => {
  const opened = vi.fn()
  const leave = setHistoryView({ toaster, onOpenGlyph: opened })
  edit('湘', 50)
  open('矛', '淋')

  stepHistory('undo')
  expect(xOf('湘')).toBe(50)
  expect(store().selectedGlyphId).toBe('g湘')
  expect(opened).toHaveBeenCalledExactlyOnceWith(false)
  expect(lastNote()).toMatchObject({
    title: '上一步改的是「湘」',
    description: '已經幫你打開。再按一次，才會復原。',
    action: { label: '回到「矛」' },
  })

  stepHistory('undo')
  expect(xOf('湘')).toBe(0)
  expect(lastNote()).toMatchObject({
    title: '已復原「湘」',
    action: { label: '回到「矛」' },
  })

  open('矛')
  stepHistory('redo')
  expect(xOf('湘')).toBe(0)
  expect(store().selectedGlyphId).toBe('g湘')
  expect(lastNote()!.title).toBe('要重做的是「湘」的修改')
  stepHistory('redo')
  expect(xOf('湘')).toBe(50)
  leave()
})

it('goes back to the line that was open', () => {
  edit('湘', 50)
  open('矛', '淋')
  stepHistory('undo')
  lastNote()!.action!.onClick()
  expect(store().editorGlyphIds).toEqual(['g矛', 'g淋'])
  expect(store().selectedGlyphId).toBe('g矛')
  expect(xOf('湘')).toBe(50)
  // It is out of sight again.
  stepHistory('undo')
  expect(xOf('湘')).toBe(50)
  expect(store().selectedGlyphId).toBe('g湘')
})

it('offers no way back to the character that is open', () => {
  open('矛')
  edit('矛', 20)
  open('湘')
  edit('湘', 50)
  open('矛')
  stepHistory('undo')
  stepHistory('undo')
  expect(lastNote()!.action!.label).toBe('回到「矛」')
  stepHistory('undo')
  expect(store().selectedGlyphId).toBe('g矛')
  expect(lastNote()).toMatchObject({
    title: '上一步改的是「矛」',
    action: undefined,
  })
})

it('keeps the line when the other character is in it', () => {
  const opened = vi.fn()
  const leave = setHistoryView({ toaster, onOpenGlyph: opened })
  open('湘', '矛')
  edit('湘', 50)
  store().setEditorActiveGlyphIndex(1)
  stepHistory('undo')
  expect(store().editorGlyphIds).toEqual(['g湘', 'g矛'])
  expect(store().editorActiveGlyphIndex).toBe(0)
  expect(opened).toHaveBeenCalledExactlyOnceWith(true)
  leave()
})

it('shows the master of the step with its character', () => {
  store().setActiveMasterId('bold')
  edit('湘', 50)
  open('矛')
  store().setActiveMasterId('light')
  stepHistory('undo')
  expect(store().activeMasterId).toBe('bold')
  expect(xOf('湘', 'bold')).toBe(50)
  stepHistory('undo')
  expect(xOf('湘', 'bold')).toBe(0)
})

it('undoes a change of many characters at once where it was made', () => {
  const change = () =>
    store().replacePathsInGlyphs(
      ['矛', '淋', '銘', '楣'].map((character) => ({
        glyphId: `g${character}`,
        layerId: 'light',
        expectedPaths:
          store().fontData!.glyphs[`g${character}`]!.layers!.light!.paths,
        removedPathIds: ['p'],
        paths: [makeBox('q', [10, 0, 50, 80])],
      }))
    )
  change()
  expect(xOf('楣')).toBe(10)
  stepHistory('undo')
  expect(xOf('楣')).toBe(0)
  expect(lastNote()!.title).toBe('已復原「矛」「淋」「銘」等 4 個字')

  // From elsewhere, they are named before.
  stepHistory('redo')
  open('矛')
  stepHistory('undo')
  expect(xOf('楣')).toBe(10)
  expect(store().selectedGlyphId).toBe('g矛')
  expect(lastNote()).toMatchObject({
    title: '上一步改的是「矛」「淋」「銘」等 4 個字',
    description: '再按一次，才會復原。',
  })
  open('魅')
  stepHistory('undo')
  expect(xOf('楣')).toBe(10)
  stepHistory('undo')
  expect(xOf('楣')).toBe(0)
})

it('names a step made in the editor before the overview undoes it', () => {
  edit('湘', 50)
  store().setWorkspaceView('overview')
  store().setSelectedGlyphId('g矛')
  stepHistory('undo')
  expect(xOf('湘')).toBe(50)
  expect(lastNote()!.title).toBe('上一步改的是「湘」')
  expect(store().workspaceView).toBe('overview')
  expect(store().selectedGlyphId).toBe('g矛')
  stepHistory('undo')
  expect(xOf('湘')).toBe(0)
  expect(lastNote()!.title).toBe('已復原「湘」')
})

it('names changes of the whole font that were made elsewhere', () => {
  edit('湘', 50)
  store().upsertKerningPair(
    { kind: 'glyph', glyph: 'g湘' },
    { kind: 'glyph', glyph: 'g矛' },
    -20
  )
  open('矛')
  stepHistory('undo')
  expect(store().fontData!.kerningPairs).toHaveLength(1)
  expect(lastNote()!.title).toBe('上一步改的是「湘」和「矛」的字距')
  stepHistory('undo')
  expect(store().fontData!.kerningPairs ?? []).toHaveLength(0)
  expect(lastNote()!.title).toBe('已復原「湘」和「矛」的字距')

  store().setWorkspaceView('overview')
  stepHistory('redo')
  stepHistory('redo')
  stepHistory('undo')
  // Another step is named in between.
  stepHistory('undo')
  expect(lastNote()!.title).toBe('上一步改的是「湘」')
  stepHistory('redo')
  expect(store().fontData!.kerningPairs).toHaveLength(1)
  expect(lastNote()!.title).toBe('已重做「湘」和「矛」的字距')
})

it('ignores quick taps after naming a step, but not steady ones', () => {
  edit('湘', 50)
  edit('湘', 60)
  open('矛')
  stepHistory('undo')
  for (let count = 0; count < 4; count += 1) {
    vi.advanceTimersByTime(150)
    pressAtOnce('undo')
  }
  expect(xOf('湘')).toBe(60)
  expect(notes).toHaveLength(1)
  vi.advanceTimersByTime(150)
  pressAtOnce('undo')
  expect(xOf('湘')).toBe(50)
  const { length } = notes
  // What is on the canvas goes back as fast as it is pressed.
  pressAtOnce('undo')
  expect(xOf('湘')).toBe(0)
  expect(notes).toHaveLength(length)
})

it('takes the way back off the screen when somebody goes on', () => {
  const dismiss = vi.spyOn(toaster, 'dismiss')
  const takeOne = () => {
    edit('湘', 50)
    open('矛')
    stepHistory('undo')
    stepHistory('undo')
    expect(lastNote()!.action!.label).toBe('回到「矛」')
    dismiss.mockClear()
  }
  takeOne()
  open('淋')
  expect(dismiss).toHaveBeenCalledWith(String(notes.length))
  takeOne()
  edit('湘', 70)
  expect(dismiss).toHaveBeenCalledWith(String(notes.length))
})

it('does not offer the way back to a character that is gone', () => {
  store().setWorkspaceView('overview')
  store().addGlyphs([{ id: 'g新', name: 'g新', unicode: '65B0' }])
  store().setWorkspaceView('editor')
  edit('湘', 50)
  open('新')
  stepHistory('undo')
  stepHistory('undo')
  expect(lastNote()!.action!.label).toBe('回到「新」')
  stepHistory('undo')
  expect(store().fontData!.glyphs['g新']).toBeDefined()
  stepHistory('undo')
  expect(store().fontData!.glyphs['g新']).toBeUndefined()
  expect(lastNote()).toMatchObject({ title: '已復原「新」', action: undefined })
})

it('leaves the note when there is nothing more to take', () => {
  const dismiss = vi.spyOn(toaster, 'dismiss')
  edit('湘', 50)
  store().setWorkspaceView('overview')
  stepHistory('undo')
  dismiss.mockClear()
  stepHistory('redo')
  expect(dismiss).not.toHaveBeenCalled()
  stepHistory('undo')
  expect(xOf('湘')).toBe(0)
})

it('names each step in the overview, also of the character edited last', () => {
  edit('湘', 50)
  store().setWorkspaceView('overview')
  expect(readHistoryPlace(store()).glyphId).toBe('g湘')
  stepHistory('undo')
  expect(xOf('湘')).toBe(50)
  expect(lastNote()!.title).toBe('上一步改的是「湘」')
  stepHistory('undo')
  expect(xOf('湘')).toBe(0)
  expect(lastNote()!.title).toBe('已復原「湘」')
  // Undone here, so it is named only afterwards.
  stepHistory('redo')
  expect(xOf('湘')).toBe(50)
  expect(lastNote()!.title).toBe('已重做「湘」')
})

it.each(['overview', 'editor'] as const)(
  'does not take away the character on the canvas unasked, added in the %s',
  (view) => {
    if (view === 'editor') store().setEditorTextState('', [], 0, 0)
    store().setWorkspaceView(view)
    store().addGlyphs([{ id: 'g新', name: 'g新', unicode: '65B0' }])
    store().setWorkspaceView('editor')
    open('新')
    stepHistory('undo')
    expect(store().fontData!.glyphs['g新']).toBeDefined()
    expect(lastNote()).toMatchObject({
      title: '上一步新增了「新」',
      description: '再按一次，才會復原。',
    })
    stepHistory('undo')
    expect(store().fontData!.glyphs['g新']).toBeUndefined()
    expect(lastNote()!.title).toBe('已復原「新」')
  }
)

it('goes back to the line, the master and the layer that were open', () => {
  edit('湘', 50)
  store().setActiveMasterId('bold')
  open('矛', '淋', '銘')
  store().setEditorActiveGlyphIndex(1)
  const readView = () => {
    const { activeMasterId, selectedLayerId, editLocation } = store()
    const { editorText, editorGlyphIds, selectedGlyphId } = store()
    return [
      { activeMasterId, selectedLayerId, editLocation },
      { editorText, editorGlyphIds, selectedGlyphId },
      store().fontData!.glyphs['g淋']!.activeLayerId,
    ]
  }
  const before = readView()
  stepHistory('undo')
  expect(store().activeMasterId).toBe('light')
  stepHistory('undo')
  expect(xOf('湘')).toBe(0)
  lastNote()!.action!.onClick()
  expect(readView()).toEqual(before)
})

it('leads back to where undo began, until something else is done', () => {
  edit('湘', 50)
  open('淋')
  edit('淋', 50)
  edit('淋', 60)
  open('矛', '銘')
  for (let count = 0; count < 5; count += 1) {
    stepHistory('undo')
    expect(lastNote()!.action!.label).toBe('回到「矛」')
  }
  expect([xOf('湘'), xOf('淋')]).toEqual([0, 0])
  lastNote()!.action!.onClick()
  expect(store().editorGlyphIds).toEqual(['g矛', 'g銘'])

  stepHistory('redo')
  stepHistory('redo')
  const { length } = notes
  edit('湘', 70)
  stepHistory('undo')
  expect(notes).toHaveLength(length)
})

it('names how many pairs a step of the kerning changed', () => {
  useStore.setState((state) => {
    state.fontData!.kerningGroups = [
      { id: 'k1', name: 'water', glyphs: ['g湘'] },
    ] as never
  })
  store().upsertKerningPair(
    { kind: 'class', classId: 'k1' },
    { kind: 'glyph', glyph: 'g矛' },
    -20
  )
  open('矛')
  stepHistory('undo')
  expect(lastNote()!.title).toBe('上一步改的是「@water」和「矛」的字距')
  useStore.setState((state) => {
    state.fontData!.kerningPairs!.push(
      ...['g淋', 'g銘'].map((glyph) => ({
        left: { kind: 'glyph' as const, glyph },
        right: { kind: 'glyph' as const, glyph: 'g矛' },
        value: 5,
      }))
    )
  })
  open('魅')
  stepHistory('undo')
  expect(lastNote()!.title).toBe('上一步改的是「淋」和「矛」等 2 組的字距')
})

it('keeps a renamed character open when the name is taken back', () => {
  store().renameGlyph('g湘', 'other')
  expect(store().selectedGlyphId).toBe('other')
  stepHistory('undo')
  expect(store().selectedGlyphId).toBe('g湘')
  expect(store().editorGlyphIds).toEqual(['g湘'])
  stepHistory('redo')
  expect(store().editorGlyphIds).toEqual(['other'])
})

it('brings a deleted character back only after naming it', () => {
  open('湘', '矛')
  store().deleteGlyphs(['g湘'])
  open('淋')
  stepHistory('undo')
  expect(store().fontData!.glyphs['g湘']).toBeUndefined()
  expect(lastNote()!.title).toBe('上一步刪除了「湘」')
  expect(store().selectedGlyphId).toBe('g淋')
  stepHistory('undo')
  expect(store().fontData!.glyphs['g湘']).toBeDefined()
})

it('forgets a named step when something else is done first', () => {
  store().upsertKerningPair(
    { kind: 'glyph', glyph: 'g湘' },
    { kind: 'glyph', glyph: 'g矛' },
    -20
  )
  open('矛')
  stepHistory('undo')
  edit('矛', 70)
  stepHistory('undo')
  expect(xOf('矛')).toBe(0)
  stepHistory('undo')
  expect(store().fontData!.kerningPairs).toHaveLength(1)
})

const makeRandom = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}

// Which layer is active follows the view and is no part of a step.
const readFont = () => {
  const { glyphs, ...font } = store().fontData!
  return JSON.stringify([
    Object.keys(glyphs)
      .sort()
      .map((id) => ({ ...glyphs[id], activeLayerId: null })),
    font.kerningPairs ?? [],
    font.kerningPairsByMaster ?? {},
    font.glyphOrder,
    font.sources,
  ])
}

it.each([1, 2, 3, 4, 5, 6])(
  'never undoes or redoes what is neither shown nor named, seed %i',
  (seed) => {
    const random = makeRandom(seed)
    const pick = <T>(list: readonly T[]) =>
      list[Math.floor(random() * list.length)]!
    const ids = () => Object.keys(store().fontData!.glyphs)
    const move = (glyphId: string) => {
      const paths =
        store().fontData!.glyphs[glyphId]!.layers![
          store().activeMasterId ?? 'light'
        ]?.paths
      const path = paths && pick(paths)
      const node = path && pick(path.nodes)
      if (!node) return
      store().updateNodePositions(glyphId, [
        {
          pathId: path.id,
          nodeId: node.id,
          newPos: { x: Math.round(random() * 500), y: node.y },
        },
      ])
    }
    const shown = () => readHistoryPlace(store()).glyphId ?? ''
    let added = 0
    const actions: Array<() => void> = [
      () => move(store().fontData!.glyphs[shown()] ? shown() : ids()[0]!),
      () => {
        const path = store().fontData!.glyphs[shown()]?.layers!.light?.paths[0]
        if (path) store().reversePaths(shown(), [path.id])
      },
      () => store().revertOtherMasters(),
      () =>
        store().replacePathsInGlyphs(
          ids()
            .filter(() => random() < 0.4)
            .map((glyphId) => ({
              glyphId,
              layerId: 'light',
              expectedPaths:
                store().fontData!.glyphs[glyphId]!.layers!.light?.paths ?? [],
              removedPathIds: [],
              paths: [makeBox(`n${(added += 1)}`, [0, 200, 90, 260])],
            }))
        ),
      () =>
        store().upsertKerningPair(
          { kind: 'glyph', glyph: 'a' },
          { kind: 'glyph', glyph: 'b' },
          Math.round(random() * 100) + 1
        ),
      () =>
        store().addGlyphs([
          { id: `new${(added += 1)}`, name: `new${added}`, unicodes: [] },
        ] as never),
      () => ids().length > 4 && store().deleteGlyphs([pick(ids())]),
      () => store().renameGlyph(pick(ids()), `named${(added += 1)}`),
      () => store().setGlyphColor(pick(ids()), [random(), 0, 0, 1] as never),
    ]
    const visits: Array<() => void> = [
      () => store().setEditorTextState('', [pick(ids())], 1, 0),
      () => store().setEditorTextState('', [pick(ids()), pick(ids())], 1, 0),
      () => store().setActiveMasterId(pick(['light', 'bold'])),
      () => store().setWorkspaceView(pick(['editor', 'overview'])),
      () => store().setSelectedGlyphId(pick(ids())),
    ]

    const states = [readFont()]
    let at = 0
    let told: string | null = null
    const placeKey = () => JSON.stringify(readHistoryPlace(store()))
    const act = (action: () => void) => {
      const { pastStates } = history()
      const before = readFont()
      action()
      if (history().pastStates.at(-1) === pastStates.at(-1)) {
        expect(readFont() === before).toBe(true)
        return
      }
      told = null
      // One step for one action.
      expect(history().pastStates.length).toBe(
        Math.min(50, pastStates.length + 1)
      )
      states.length = at + 1
      states.push(readFont())
      at += 1
    }
    const press = (step: 'undo' | 'redo', isQuick = false) => {
      const before = store()
      const entries = step === 'undo' ? 'pastStates' : 'futureStates'
      const entry = history()[entries].at(-1)
      const own = shown()
      const placeBefore = placeKey()
      if (!told?.endsWith(placeBefore)) told = null
      const said = lastNote()
      const saidCount = notes.length
      const wasNamed = told === step + placeBefore
      store().markDraftSaved()
      if (isQuick) pressAtOnce(step)
      else stepHistory(step)
      const after = store().fontData!.glyphs
      const changed = [
        ...new Set([...Object.keys(before.fontData!.glyphs), ...ids()]),
      ].filter((id) => {
        const [one, other] = [before.fontData!.glyphs[id], after[id]]
        return (
          JSON.stringify({ ...one, activeLayerId: null }) !==
          JSON.stringify({ ...other, activeLayerId: null })
        )
      })
      if (!entry) {
        expect(changed).toEqual([])
        return
      }
      if (history()[entries].at(-1) === entry) {
        // Only told, which must not go on for ever.
        expect(changed).toEqual([])
        expect(readFont() === states[at]).toBe(true)
        if (isQuick && wasNamed) {
          expect(notes.length).toBe(saidCount)
          return
        }
        expect(notes.length).toBe(saidCount + 1)
        expect(told).not.toBe(step + placeKey())
        told = step + placeKey()
        return
      }
      const wasTold = wasNamed
      expect(isQuick && wasNamed).toBe(false)
      told = null
      at += step === 'undo' ? -1 : 1
      expect(readFont() === states[at]).toBe(true)
      const isEditor = before.workspaceView === 'editor'
      const unseen = changed.filter(
        (id) => !isEditor || id !== own || !before.fontData!.glyphs[id]
      )
      if (isEditor && before.fontData!.glyphs[own] && !after[own]) {
        // A new name keeps it open.
        expect(wasTold || shown() !== own).toBe(true)
      }
      if (unseen.length > 0) {
        const names = wasTold ? [said!, lastNote()!] : [lastNote()!]
        expect(notes.length).toBe(saidCount + 1)
        const shownNames = changed.map((id) => {
          const glyph = (after[id] ?? before.fontData!.glyphs[id])!
          const [code] = glyph.unicodes ?? []
          return code ? String.fromCodePoint(parseInt(code, 16)) : glyph.name
        })
        for (const { title } of names) {
          if (new Set(shownNames).size > 3) expect(title).toMatch(/等 \d+ 個字/)
          else for (const name of shownNames) expect(title).toContain(name)
        }
        const isFromHere =
          entry.place?.view === before.workspaceView &&
          (entry.place?.view !== 'editor' || entry.place.glyphId === own)
        expect(wasTold || isFromHere).toBe(true)
      }
      // Autosave and Git sync see all of it.
      const { dirtyGlyphIds, deletedGlyphIds, localDirtyGlyphIds } = store()
      for (const id of changed) {
        expect(after[id] ? dirtyGlyphIds : deletedGlyphIds).toContain(id)
        if (after[id]) expect(localDirtyGlyphIds).toContain(id)
      }
    }

    for (let count = 0; count < 220; count += 1) {
      const chance = random()
      if (chance < 0.35) act(pick(actions))
      else if (chance < 0.55) {
        pick(visits)()
      } else press(chance < 0.85 ? 'undo' : 'redo', random() < 0.3)
      expect(history().pastStates.length).toBeLessThanOrEqual(50)
    }
    const end = history().pastStates.length
    for (const step of ['undo', 'redo'] as const) {
      const entries = step === 'undo' ? 'pastStates' : 'futureStates'
      for (let count = 0; history()[entries].length > 0; count += 1) {
        expect(count).toBeLessThan(200)
        press(step)
      }
    }
    expect(history().pastStates.length).toBeGreaterThanOrEqual(end)
    expect(readFont() === states.at(-1)).toBe(true)
  }
)
