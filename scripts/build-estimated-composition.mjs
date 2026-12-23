// Estimates where the parts sit in characters that GlyphWiki draws stroke by
// stroke (仁, 充, 盆), from the characters that share a part with them.
import { readFileSync, writeFileSync } from 'node:fs'

const COMPOSITION_PATH = 'public/glyphwiki/composition.txt'
const IDS_PATH = 'public/ids/ids_babelstone.txt'
const OUTPUT_PATH = 'public/glyphwiki/estimated.txt'

const PART_COUNTS = new Map([
  ...Array.from('⿰⿱⿴⿵⿶⿷⿸⿹⿺', (operator) => [operator, 2]),
  ...Array.from('⿲⿳', (operator) => [operator, 3]),
])
const MAX_EVIDENCE = 10
const GENERAL_WEIGHT = 0.5

const readLines = (path) => readFileSync(path, 'utf-8').split('\n')

const isPart = (character) => {
  const code = character.codePointAt(0)
  return (
    code >= 0x2e80 &&
    !(code >= 0x2ff0 && code <= 0x31ef) &&
    !(code >= 0xe000 && code <= 0xf8ff)
  )
}

// A character, or { operator, parts }. Null for parts without a character.
const parseIds = (ids) => {
  const characters = Array.from(ids)
  let position = 0
  const read = () => {
    const character = characters[position]
    position += 1
    if (character === undefined) return null
    const count = PART_COUNTS.get(character)
    if (!count) return isPart(character) ? character : null
    const parts = []
    for (let index = 0; index < count; index += 1) {
      const part = read()
      if (!part) return null
      parts.push(part)
    }
    return { operator: character, parts }
  }
  const tree = read()
  return tree?.operator && position === characters.length ? tree : null
}

const countParts = (tree) =>
  typeof tree === 'string'
    ? 1
    : tree.parts.reduce((sum, part) => sum + countParts(part), 0)

const median = (values) =>
  values.sort((left, right) => left - right)[values.length >> 1]

const layouts = new Map()
for (const line of readLines(COMPOSITION_PATH)) {
  const [target, ...columns] = line.split('\t')
  if (columns.length > 1) {
    layouts.set(
      target,
      columns.map((column) => column.split(':')[1].split(',').map(Number))
    )
  }
}

const trees = new Map()
for (const line of readLines(IDS_PATH)) {
  const [target, ...columns] = line.split('\t')
  const alternatives = columns.flatMap((column) => column.split(';'))
  // The fewer parts, the less there is to guess: 肴 is 㐅 over 有.
  const [tree] = alternatives
    .flatMap((ids) => parseIds(ids) ?? [])
    .sort((left, right) => countParts(left) - countParts(right))
  if (target && tree) trees.set(target, tree)
}

const evidence = new Map()
const addEvidence = (key, target, boxes) => {
  const known = evidence.get(key)
  if (known) known.push({ target, boxes })
  else evidence.set(key, [{ target, boxes }])
}
const keyOf = ({ operator, parts }, index) =>
  typeof parts[index] === 'string' ? `${operator}${index}${parts[index]}` : null
for (const [target, tree] of trees) {
  const boxes = layouts.get(target)
  if (boxes?.length !== tree.parts.length) continue
  addEvidence(tree.operator, target, boxes)
  tree.parts.forEach((_, index) => {
    const key = keyOf(tree, index)
    if (key) addEvidence(key, target, boxes)
  })
}

const SIDES = [0, 1, 2, 3]
const mediansOf = (entries) =>
  entries[0].boxes.map((_, part) =>
    SIDES.map((side) => median(entries.map(({ boxes }) => boxes[part][side])))
  )

const summaries = new Map()
const summarize = (key, target) => {
  const entries = evidence.get(key) ?? []
  // Leaving the character out only matters among few.
  if (entries.length <= MAX_EVIDENCE) {
    const others = entries.filter((entry) => entry.target !== target)
    return others.length > 0
      ? { medians: mediansOf(others), weight: others.length }
      : null
  }
  if (!summaries.has(key)) {
    summaries.set(key, { medians: mediansOf(entries), weight: MAX_EVIDENCE })
  }
  return summaries.get(key)
}

const estimate = (target, tree) => {
  const general = summarize(tree.operator, target)
  if (!general) return null
  const sets = [{ ...general, weight: GENERAL_WEIGHT }]
  tree.parts.forEach((_, index) => {
    const key = keyOf(tree, index)
    const known = key && summarize(key, target)
    if (known) sets.push(known)
  })
  const total = sets.reduce((sum, { weight }) => sum + weight, 0)
  return tree.parts.map((_, index) =>
    SIDES.map(
      (side) =>
        sets.reduce(
          (sum, { medians, weight }) => sum + weight * medians[index][side],
          0
        ) / total
    )
  )
}
const flatten = (target, tree) => {
  const boxes = estimate(target, tree)
  if (!boxes) return null
  const placed = []
  for (const [index, part] of tree.parts.entries()) {
    if (typeof part === 'string') {
      placed.push({ part, box: boxes[index] })
      continue
    }
    const inner = flatten(target, part)
    if (!inner) return null
    const union = [0, 1, 2, 3].map((side) =>
      Math[side < 2 ? 'min' : 'max'](...inner.map(({ box }) => box[side]))
    )
    const outer = boxes[index]
    for (const { part: innerPart, box } of inner) {
      placed.push({
        part: innerPart,
        box: box.map((value, side) => {
          const axis = side % 2
          return (
            outer[axis] +
            ((value - union[axis]) /
              Math.max(1, union[axis + 2] - union[axis])) *
              (outer[axis + 2] - outer[axis])
          )
        }),
      })
    }
  }
  return placed
}

const lines = []
for (const [target, tree] of trees) {
  if (layouts.has(target)) continue
  const parts = flatten(target, tree)
  if (parts) {
    lines.push(
      [
        target,
        ...parts.map(
          ({ part, box }) => `${part}:${box.map(Math.round).join(',')}`
        ),
      ].join('\t')
    )
  }
}
lines.sort()
writeFileSync(OUTPUT_PATH, `${lines.join('\n')}\n`)
console.log(`Wrote ${lines.length} estimated compositions to ${OUTPUT_PATH}`)
