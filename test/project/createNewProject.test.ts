import 'fake-indexeddb/auto'

import { describe, expect, it } from 'vitest'
import { createNewBlankProject } from '@/features/home/utils/createNewProject'
import {
  loadProjectDraftMetadata,
  loadProjectGlyphGeometry,
} from '@/lib/project/projectRepository'

describe('new blank project creation', () => {
  it('creates a saved project with required font info and .notdef', async () => {
    const created = await createNewBlankProject('New Test Font')

    const draft = await loadProjectDraftMetadata(created.id)
    const notdefGeometry = await loadProjectGlyphGeometry(created.id, '.notdef')

    expect(created.summary.title).toBe('New Test Font')
    expect(draft?.fontData?.fontInfo?.familyName).toBe('New Test Font')
    expect(draft?.fontData?.glyphOrder).toEqual(['.notdef'])
    expect(draft?.projectUiState).toMatchObject({
      selectedGlyphId: '.notdef',
      selectedLayerId: 'public.default',
      overviewSectionId: 'all',
    })
    expect(draft?.fontData?.lineMetricsHorizontalLayout).toEqual({
      ascender: { value: 880 },
      descender: { value: -120 },
    })
    const notdef = notdefGeometry?.layers?.['public.default']
    expect(notdef?.paths).toHaveLength(2)
    expect(notdef?.metrics).toEqual({ width: 1000, lsb: 100, rsb: 100 })
  })
})
