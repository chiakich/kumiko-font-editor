import type { Arguments } from '@/features/common/assistant/assistantProject'
import type { Rect } from '@/lib/components/componentAssembly'
import type { LayoutPart } from '@/lib/components/glyphAssembly'

const isRect = (value: unknown): value is Rect =>
  typeof value === 'object' &&
  value !== null &&
  (['xMin', 'yMin', 'xMax', 'yMax'] as const).every((side) =>
    Number.isFinite((value as Rect)[side])
  ) &&
  (value as Rect).xMin < (value as Rect).xMax &&
  (value as Rect).yMin < (value as Rect).yMax

interface PartRequest {
  part: string
  from?: string
  box?: Rect
}

export const readPartRequests = (value: unknown): PartRequest[] | null => {
  if (value === undefined) {
    return null
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('"parts" must be a list of parts.')
  }
  return value.map(({ part, from, box }: Arguments) => {
    if (typeof part !== 'string' || [...part].length !== 1) {
      throw new Error('Each part needs "part", one character.')
    }
    if (box !== undefined && !isRect(box)) {
      throw new Error(
        `The box of ${part} needs xMin < xMax and yMin < yMax in font units.`
      )
    }
    return {
      part,
      ...(typeof from === 'string' ? { from } : {}),
      ...(box === undefined ? {} : { box }),
    }
  })
}

// Changes the known parts if all requested ones are among them; otherwise the
// request describes the whole character.
export const planLayout = (
  known: LayoutPart[],
  requests: PartRequest[] | null,
  toForm: (part: string) => string,
  toSlot: (box: Rect) => LayoutPart['slot']
): LayoutPart[] => {
  if (!requests) {
    return known
  }
  const free = [...known]
  const matches = requests.map(({ part }) => {
    const index = free.findIndex(
      (other) => other.part === part || toForm(other.part) === toForm(part)
    )
    return index < 0 ? undefined : free.splice(index, 1)[0]
  })
  const planned = requests.map((request, index): LayoutPart => {
    const match = matches[index]
    if (match) {
      return { ...match, ...request }
    }
    if (!request.box) {
      throw new Error(
        `Kumiko does not know where ${request.part} goes in this character. Give its box.`
      )
    }
    return { ...request, slot: toSlot(request.box) }
  })
  return matches.every(Boolean)
    ? known.map((part) => {
        const index = matches.indexOf(part)
        return index < 0 ? part : planned[index]!
      })
    : planned
}
