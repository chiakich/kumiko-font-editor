import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  GLYPH_FIELD_PLACES,
  LAYER_FIELD_PLACES,
  PERSONAL_CUSTOM_DATA_KEYS,
  UI_VALUE_PLACES,
} from '@/lib/personal/fieldPlaces'
import { takePersonal } from '@/lib/personal/personalGlyph'

const listSources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return listSources(path)
    return /(?<!\.test)\.tsx?$/.test(entry.name) ? [path] : []
  })

const personalOf = (places: Record<string, string>) =>
  Object.keys(places).filter((field) => places[field] === 'personal')

describe('where each field belongs', () => {
  it('takes every personal field out of a glyph', () => {
    const personal = Object.fromEntries(
      personalOf(GLYPH_FIELD_PLACES).map((field) => [field, 1])
    )
    const layer = Object.fromEntries(
      personalOf(LAYER_FIELD_PLACES).map((field) => [field, 1])
    )
    const customData = Object.fromEntries(
      PERSONAL_CUSTOM_DATA_KEYS.map((key) => [key, 1])
    )
    const { values } = takePersonal({
      id: 'A',
      name: 'A',
      ...personal,
      customData,
      layers: { light: { id: 'light', type: 'master', ...layer } },
    } as never)
    expect(Object.keys(values)).toHaveLength(
      Object.keys({ ...personal, ...layer, ...customData }).length +
        // A layer has a colour too.
        1
    )
  })

  it('knows every value that is kept next to a project', () => {
    const keys = new Set<string>()
    for (const path of listSources('src')) {
      const text = readFileSync(path, 'utf8')
      if (
        !/(save|load)KumikoUiValue|UI_KEY|UI_STATE_KEY|GLYPH_EDIT_TIMES_KEY/.test(
          text
        )
      )
        continue
      for (const [, key] of text.matchAll(
        /const (?:UI|SHEET|[A-Z_]+_UI|PROJECT_UI_STATE|UFO_GLYPH_EDIT_TIMES)_KEY = '([^']+)'/g
      )) {
        keys.add(key!)
      }
      const [, prefix] = /=> `(\w+):\$\{glyphId\}`/.exec(text) ?? []
      if (prefix) keys.add(prefix)
    }
    expect([...keys].sort()).toEqual(Object.keys(UI_VALUE_PLACES).sort())
  })
})
