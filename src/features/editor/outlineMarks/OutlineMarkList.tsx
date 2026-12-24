import { Box, Button, Stack, Text } from '@chakra-ui/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  openMark,
  useOutlineMarksStore,
} from '@/features/common/qualityCheck/outlineMarksStore'
import { describeFault } from '@/features/editor/outlineMarks/faultMessages'
import type { OutlineFault } from '@/lib/qualityCheck/outlineFaults'

const FIRST_SHOWN = 5

export function OutlineMarkList({
  glyphId,
  faults,
}: {
  glyphId: string
  faults: OutlineFault[]
}) {
  const { t } = useTranslation()
  const openedId = useOutlineMarksStore((state) => state.opened?.faultId)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const shown = expandedId === glyphId ? faults : faults.slice(0, FIRST_SHOWN)

  return (
    <Stack gap={1} mx={-2}>
      {shown.map((fault) => (
        <Box
          key={fault.id}
          w="100%"
          px={2}
          py={1.5}
          borderRadius="sm"
          textAlign="left"
          cursor="pointer"
          bg={fault.id === openedId ? 'muted' : undefined}
          _hover={{ bg: 'muted' }}
          asChild
        >
          <button
            type="button"
            data-outline-mark-row
            onClick={() =>
              openMark({ glyphId, faultId: fault.id, from: 'list' })
            }
          >
            <Text as="span" display="block" fontSize="sm" fontWeight="700">
              <Text as="span" color="red.500" aria-hidden="true">
                {'! '}
              </Text>
              {describeFault(t, fault).title}
            </Text>
          </button>
        </Box>
      ))}
      {shown.length < faults.length ? (
        <Button
          size="xs"
          variant="ghost"
          alignSelf="flex-start"
          onClick={() => setExpandedId(glyphId)}
        >
          {t('editor.outlineMarks.showAll', { count: faults.length })}
        </Button>
      ) : null}
    </Stack>
  )
}
