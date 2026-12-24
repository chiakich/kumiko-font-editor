import { Button, Grid, GridItem, Input, Stack, Text } from '@chakra-ui/react'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GlyphLayerData } from '@/domain'
import { getLayerExtent } from '@/font/inkExtent'
import {
  centreCell,
  editCell,
  getCell,
  type CellField,
} from '@/features/editor/vertical/cell'
import { openInColumn } from '@/features/editor/vertical/writingDirection'
import { getShownLayer } from '@/font/designspaceLocation'
import { findVerticalAlternate } from '@/lib/openTypeFeatures/verticalAlternates'
import { getCellBearings } from '@/sceneView/cellBearings'
import { useStore } from '@/store'

const FIELDS: Array<{ id: CellField; label: string }> = [
  { id: 'top', label: 'editor.verticalTop' },
  { id: 'height', label: 'editor.verticalHeight' },
  { id: 'bottom', label: 'editor.verticalBottom' },
]

interface VerticalMetricsFieldsProps {
  glyphId: string
  layer: GlyphLayerData
  isReadOnly: boolean
}

export function VerticalMetricsFields({
  glyphId,
  layer,
  isReadOnly,
}: VerticalMetricsFieldsProps) {
  const { t } = useTranslation()
  const fontData = useStore((state) => state.fontData)
  const alternate = findVerticalAlternate(fontData, glyphId)
  const preview = useStore((state) =>
    state.previewGlyphMetrics?.glyphId === glyphId
      ? state.previewGlyphMetrics.metrics.vertical
      : undefined
  )
  const [draft, setDraft] = useState<{ field: CellField; text: string } | null>(
    null
  )
  const isTakenBackRef = useRef(false)
  const { cell, bearings } = useMemo(() => {
    const cell = getCell(fontData ?? {}, layer)
    const ink = getLayerExtent(layer, (baseId) =>
      getShownLayer(
        fontData?.glyphs[baseId],
        null,
        layer.associatedMasterId ?? null
      )
    )
    return { cell, bearings: getCellBearings(cell, ink) }
  }, [fontData, layer])
  const shown = preview ?? bearings
  const valueOf = (field: CellField) =>
    field === 'height' ? cell.height : (shown?.[field] ?? null)

  const save = (next: { top: number; height: number }) => {
    if (isReadOnly) return
    useStore.getState().updateGlyphVerticalMetrics(glyphId, {
      ...(next.top !== cell.top && { origin: next.top }),
      ...(next.height !== cell.height && { height: next.height }),
    })
  }
  const commit = () => {
    const value = Number(draft?.text)
    if (draft?.text.trim() && Number.isFinite(value) && !isTakenBackRef.current)
      save(editCell(cell, bearings, draft.field, value))
    isTakenBackRef.current = false
    setDraft(null)
  }
  const isCentred = !bearings || Math.abs(bearings.top - bearings.bottom) <= 1

  return (
    <Stack gap={3}>
      <Grid templateColumns="repeat(3, minmax(0, 1fr))" gap={3}>
        {FIELDS.map(({ id: field, label }) => (
          <GridItem key={field}>
            <Text fontSize="xs" color="mutedForeground" mb={1}>
              {t(label)}
            </Text>
            <Input
              aria-label={t(label)}
              size="sm"
              type="number"
              value={
                draft?.field === field ? draft.text : (valueOf(field) ?? '')
              }
              disabled={isReadOnly || valueOf(field) === null}
              onChange={({ target }) => setDraft({ field, text: target.value })}
              onBlur={commit}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Enter') event.currentTarget.blur()
                if (event.key === 'Escape') {
                  isTakenBackRef.current = true
                  event.currentTarget.blur()
                }
              }}
            />
          </GridItem>
        ))}
      </Grid>
      {bearings ? (
        <Button
          size="xs"
          variant="outline"
          alignSelf="flex-start"
          disabled={isReadOnly || isCentred}
          title={t('editor.verticalCentreHint')}
          onClick={() => save(centreCell(cell, bearings))}
        >
          {t('editor.verticalCentre')}
        </Button>
      ) : null}
      {alternate ? (
        <Stack gap={1} align="flex-start">
          <Text fontSize="xs">
            {t('editor.verticalAlternate', { glyph: alternate })}
          </Text>
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              openInColumn(
                useStore.getState().editorActiveGlyphIndex,
                alternate
              )
            }
          >
            {t('editor.verticalAlternateOpen')}
          </Button>
        </Stack>
      ) : (
        <Text fontSize="xs" color="mutedForeground">
          {t('editor.verticalMetricsHint')}
        </Text>
      )}
    </Stack>
  )
}
