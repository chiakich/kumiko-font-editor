import { useState } from 'react'
import {
  Box,
  Button,
  HStack,
  Input,
  SimpleGrid,
  Stack,
  Text,
  Field,
} from '@chakra-ui/react'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import type { FontAxis } from '@/domain'
import { AxisLocationFields } from '@/features/common/projectControl/fontSettings/components/AxisLocationFields'
import { NumberField } from '@/features/common/projectControl/fontSettings/components/fields'
import { AddMasterModal } from '@/features/common/projectControl/fontSettings/components/AddMasterModal'
import {
  parseLocation,
  parseNumber,
  stringifyJson,
  type SourceDraft,
} from '@/features/common/projectControl/fontSettings/utils/model'
import { useTranslation } from 'react-i18next'

interface FontSourcesTabProps {
  axes: FontAxis[]
  sources: SourceDraft[]
  onApply: () => Promise<boolean>
  onClose: () => void
  onSourcesChange: (sources: SourceDraft[]) => void
}

export function FontSourcesTab({
  axes,
  sources,
  onApply,
  onClose,
  onSourcesChange,
}: FontSourcesTabProps) {
  const { t } = useTranslation()
  const [isAddOpen, setIsAddOpen] = useState(false)
  const [removing, setRemoving] = useState<SourceDraft | null>(null)

  const updateSource = (index: number, update: Partial<SourceDraft>) => {
    onSourcesChange(
      sources.map((source, sourceIndex) =>
        sourceIndex === index ? { ...source, ...update } : source
      )
    )
  }

  return (
    <Stack gap={3}>
      <HStack justify="space-between">
        <Text fontWeight="semibold">{t('projectControl.sourcesTitle')}</Text>
        <Button size="sm" onClick={() => setIsAddOpen(true)}>
          {t('projectControl.addMaster')}
        </Button>
      </HStack>

      {isAddOpen ? (
        <AddMasterModal
          axes={axes}
          sources={sources}
          onApply={onApply}
          onClose={() => setIsAddOpen(false)}
          onSettled={onClose}
        />
      ) : null}

      {removing ? (
        <ConfirmDialog
          title={t('projectControl.removeMaster')}
          cancelLabel={t('projectControl.keep')}
          confirmLabel={t('projectControl.remove')}
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            onSourcesChange(sources.filter(({ id }) => id !== removing.id))
            setRemoving(null)
          }}
        >
          {t('projectControl.removeMasterBody', { name: removing.name })}
        </ConfirmDialog>
      ) : null}

      {sources.map((source, index) => (
        <Box key={source.id} borderWidth="1px" p={3}>
          <SimpleGrid columns={{ base: 1, lg: 2 }} gap={3}>
            <Field.Root>
              <Field.Label textStyle="label">
                {t('projectControl.name')}
              </Field.Label>
              <Input
                value={source.name}
                onChange={(event) =>
                  updateSource(index, { name: event.target.value })
                }
              />
            </Field.Root>
            <NumberField
              label={t('projectControl.italicAngle')}
              value={source.italicAngle}
              onChange={(value) =>
                updateSource(index, {
                  italicAngle: parseNumber(value) ?? 0,
                })
              }
            />
          </SimpleGrid>
          {axes.length > 0 ? (
            <Box mt={3}>
              <AxisLocationFields
                axes={axes}
                location={parseLocation(source.locationText)}
                onChange={(location) =>
                  updateSource(index, {
                    location,
                    locationText: stringifyJson(location),
                  })
                }
              />
            </Box>
          ) : null}
          <SimpleGrid columns={{ base: 1, lg: 4 }} gap={3} mt={3}>
            {(['ascender', 'descender', 'xHeight', 'capHeight'] as const).map(
              (metric) => (
                <NumberField
                  key={metric}
                  label={metric}
                  value={source.lineMetricsHorizontalLayout?.[metric]?.value}
                  onChange={(value) =>
                    updateSource(index, {
                      lineMetricsHorizontalLayout: {
                        ...(source.lineMetricsHorizontalLayout ?? {}),
                        [metric]: {
                          value: parseNumber(value) ?? 0,
                        },
                      },
                    })
                  }
                />
              )
            )}
          </SimpleGrid>
          <HStack justify="flex-end" mt={3}>
            <Button
              size="sm"
              variant="ghost"
              disabled={sources.length === 1}
              onClick={() => setRemoving(source)}
            >
              {t('projectControl.remove')}
            </Button>
          </HStack>
        </Box>
      ))}
    </Stack>
  )
}
