import { Box, Button, Grid, GridItem, Stack, Text } from '@chakra-ui/react'
import { NativeSelect } from '@/components/ui/native-select'
import { GlyphArtwork } from '@/features/common/glyphPreview/GlyphArtwork'
import { GlyphFeatureTags } from '@/features/common/openTypeFeatures/components/GlyphFeatureTags'
import { GlyphColorLabelPicker } from '@/features/common/glyphInspector/components/GlyphColorLabelPicker'
import { UnfinishedNotice } from '@/features/common/unfinished/UnfinishedNotice'
import { ReviewNotice } from '@/features/common/glyphInspector/components/ReviewNotice'
import {
  getGlyphBlockLabel,
  getGlyphDisplayCharacter,
  getGlyphOverviewStats,
  getGlyphScriptLabel,
} from '@/lib/glyph/glyphOverview'
import { getPrimaryGlyphUnicode } from '@/lib/glyph/glyphUnicode'
import type { GlyphData, GlyphLayerData, KumikoColor } from '@/domain'
import { useStore, type WorkspaceView } from '@/store'
import { getCharacterFont } from '@/design/typography'
import { useTranslation } from 'react-i18next'
import { PageSearch } from 'iconoir-react'

interface GlyphSummaryCardProps {
  activeLayer: GlyphLayerData | null
  availableLayers: Array<{ id: string; name: string }>
  glyph: GlyphData
  workspaceView: WorkspaceView
  // The editor uses a dedicated LayerListCard instead of this inline select.
  showLayerSelect?: boolean
  onDeleteGlyph: () => void
  onEnterEditor: () => void
  onGlyphColorChange: (color: KumikoColor | null) => void
  onOpenQualityCheck?: () => void
  onLayerChange: (layerId: string) => void
}

export function GlyphSummaryCard({
  activeLayer,
  availableLayers,
  glyph,
  workspaceView,
  showLayerSelect = true,
  onDeleteGlyph,
  onEnterEditor,
  onGlyphColorChange,
  onOpenQualityCheck,
  onLayerChange,
}: GlyphSummaryCardProps) {
  const { t } = useTranslation()

  const overviewStats = getGlyphOverviewStats(glyph)
  const character = getGlyphDisplayCharacter(glyph)
  const isVisible = character && !/^[\p{Z}\p{C}]$/u.test(character)
  const glyphMap = useStore((state) => state.fontData?.glyphs)

  return (
    <Box
      p={4}
      bg="card"
      borderRadius="sm"
      boxShadow="inset 0 6px 0 rgba(247, 235, 64, 0.9)"
    >
      <Stack gap={2}>
        <Text
          fontFamily={getCharacterFont(character ?? '')}
          fontWeight="900"
          color="foreground"
          fontSize="3xl"
          lineHeight="0.88"
          pt={2}
        >
          {isVisible ? character : glyph.name}
        </Text>
        <Text fontSize="xs" color="mutedForeground" fontFamily="mono">
          {glyph.id}
        </Text>
        {workspaceView === 'overview' && glyphMap && (
          <Box
            mt={1}
            p={2}
            h="128px"
            borderRadius="sm"
            bg="background"
            color="foreground"
            fontSize="7xl"
          >
            <GlyphArtwork glyph={glyph} glyphMap={glyphMap} />
          </Box>
        )}
        <ReviewNotice glyphIds={[glyph.id]} />
        <UnfinishedNotice glyphIds={[glyph.id]} />
        <GlyphColorLabelPicker
          value={glyph.color}
          onChange={onGlyphColorChange}
        />
        {showLayerSelect && availableLayers.length > 0 && (
          <Box>
            <Text
              fontSize="xs"
              color="mutedForeground"
              mb={1}
              fontFamily="mono"
            >
              {t('glyphInspector.layerMaster')}
            </Text>
            <NativeSelect
              size="sm"
              fieldProps={{
                value: activeLayer?.id ?? '',
                onChange: (event) => onLayerChange(event.target.value),
              }}
            >
              {availableLayers.map((layer) => (
                <option key={layer.id} value={layer.id}>
                  {layer.name || layer.id}
                </option>
              ))}
            </NativeSelect>
          </Box>
        )}
        {workspaceView === 'overview' && (
          <>
            <Grid templateColumns="repeat(2, minmax(0, 1fr))" gap={2}>
              <GridItem>
                <Text fontSize="xs" color="mutedForeground" fontFamily="mono">
                  {t('glyphInspector.unicode')}
                </Text>
                <Text fontSize="sm" color="foreground" fontFamily="mono">
                  {getPrimaryGlyphUnicode(glyph) ?? '未編碼'}
                </Text>
              </GridItem>
              <GridItem>
                <Text fontSize="xs" color="mutedForeground" fontFamily="mono">
                  {t('glyphInspector.script')}
                </Text>
                <Text fontSize="sm" color="foreground">
                  {getGlyphScriptLabel(glyph)}
                </Text>
              </GridItem>
              <GridItem>
                <Text fontSize="xs" color="mutedForeground" fontFamily="mono">
                  {t('glyphInspector.block')}
                </Text>
                <Text fontSize="sm" color="foreground">
                  {getGlyphBlockLabel(glyph)}
                </Text>
              </GridItem>
              <GridItem>
                <Text fontSize="xs" color="mutedForeground" fontFamily="mono">
                  {t('glyphInspector.contoursComponents')}
                </Text>
                <Text fontSize="sm" color="foreground" fontFamily="mono">
                  {overviewStats?.contourCount ?? 0} /{' '}
                  {overviewStats?.componentCount ?? 0}
                </Text>
              </GridItem>
            </Grid>
            <GlyphFeatureTags glyphId={glyph.id} />
            <Button size="sm" onClick={onEnterEditor}>
              {t('glyphInspector.enterGlyphEditor')}
            </Button>
            {onOpenQualityCheck ? (
              <Button size="sm" variant="outline" onClick={onOpenQualityCheck}>
                <PageSearch width={14} height={14} />
                {t('qualityCheck.title')}
              </Button>
            ) : null}
            <Button size="sm" variant="outline" onClick={onDeleteGlyph}>
              {t('glyphInspector.deleteGlyph')}
            </Button>
          </>
        )}
      </Stack>
    </Box>
  )
}
