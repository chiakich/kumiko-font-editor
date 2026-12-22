import { Stack } from '@chakra-ui/react'
import { useCallback, useMemo, useState } from 'react'
import type { FontData, GlyphData } from '@/domain'
import {
  createEmptyOpenTypeFeaturesState,
  deriveGlyphAnchorBehaviors,
  type OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures'
import { listOrphanedGlyphs } from '@/features/common/openTypeFeatures/utils/glyphRules'
import { AnchorBehaviorList } from '@/features/editor/rightPanel/behaviors/AnchorBehaviorList'
import { GlyphFeatureRules } from '@/features/editor/rightPanel/behaviors/GlyphFeatureRules'
import { UnusedGlyphDialog } from '@/features/editor/rightPanel/behaviors/UnusedGlyphDialog'
import { useStore } from '@/store'

interface BehaviorsPanelProps {
  fontData: FontData
  glyph: GlyphData
}

export function BehaviorsPanel({ fontData, glyph }: BehaviorsPanelProps) {
  const [unusedGlyphIds, setUnusedGlyphIds] = useState<readonly string[]>([])
  const updateFontSettings = useStore((state) => state.updateFontSettings)
  const upsertAnchorBehavior = useStore((state) => state.upsertAnchorBehavior)
  const deleteAnchorBehavior = useStore((state) => state.deleteAnchorBehavior)
  const features = useMemo(
    () => fontData.openTypeFeatures ?? createEmptyOpenTypeFeaturesState(),
    [fontData.openTypeFeatures]
  )
  const anchorRows = useMemo(
    () => deriveGlyphAnchorBehaviors(fontData, glyph.id),
    [fontData, glyph.id]
  )
  const handleChange = useCallback(
    (next: OpenTypeFeaturesState) =>
      updateFontSettings({ openTypeFeatures: next }),
    [updateFontSettings]
  )

  return (
    <Stack gap={6}>
      <GlyphFeatureRules
        key={glyph.id}
        fontData={fontData}
        glyphId={glyph.id}
        state={features}
        onStateChange={handleChange}
        onRuleDeleted={(next, { rule }) => {
          handleChange(next)
          setUnusedGlyphIds(listOrphanedGlyphs(next, fontData, rule))
        }}
      />
      <AnchorBehaviorList
        currentGlyphId={glyph.id}
        rows={anchorRows}
        onCommit={upsertAnchorBehavior}
        onDelete={(row) => deleteAnchorBehavior(row.glyphId, row.id)}
      />
      <UnusedGlyphDialog
        glyphIds={unusedGlyphIds}
        onClose={() => setUnusedGlyphIds([])}
      />
    </Stack>
  )
}
