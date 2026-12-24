import type { GlyphData } from '@/domain'
import type { useRightPanelModel } from '@/features/common/glyphInspector/hooks/useRightPanelModel'
import { DesignspaceLocationControl } from '@/features/editor/canvas/workspace/components/DesignspaceLocationControl'
import { InterpolationDiagnosticsCard } from '@/features/editor/rightPanel/components/InterpolationDiagnosticsCard'
import { LayerListCard } from '@/features/editor/rightPanel/components/LayerListCard'
import { MetricsCard } from '@/features/editor/rightPanel/components/MetricsCard'
import { ChecksRow } from '@/features/editor/windows/ChecksRow'
import { CommentsRow } from '@/features/editor/windows/CommentsRow'
import { FeaturesRow } from '@/features/editor/windows/FeaturesRow'
import { GlyphHeader } from '@/features/editor/windows/GlyphHeader'
import { GuidelinesRow } from '@/features/editor/windows/GuidelinesRow'
import { SectionList } from '@/features/editor/windows/SectionList'

type Panel = ReturnType<typeof useRightPanelModel>

export function GlyphTab({ panel, glyph }: { panel: Panel; glyph: GlyphData }) {
  const isReadOnly = panel.isInterpolatedPreview
  return (
    <SectionList>
      <GlyphHeader glyph={glyph} onColorChange={panel.handleGlyphColorChange} />
      <LayerListCard
        glyphId={glyph.id}
        layers={panel.availableLayers}
        activeLayerId={glyph.activeLayerId ?? 'public.default'}
        onSelectLayer={panel.selectLayer}
      />
      <DesignspaceLocationControl />
      <InterpolationDiagnosticsCard
        diagnostics={panel.interpolationDiagnostics}
        glyph={glyph}
      />
      <MetricsCard
        glyphId={glyph.id}
        layer={panel.activeLayer}
        layerMetrics={panel.activeLayerMetrics}
        isReadOnly={isReadOnly}
        onMetricsChange={panel.handleMetricsChange}
      />
      <ChecksRow />
      <GuidelinesRow
        glyphId={glyph.id}
        layer={panel.activeLayer ?? null}
        isReadOnly={isReadOnly}
      />
      <CommentsRow glyph={glyph} />
      <FeaturesRow glyphId={glyph.id} />
    </SectionList>
  )
}
