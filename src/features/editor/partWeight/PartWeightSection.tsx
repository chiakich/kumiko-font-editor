import { Button, Grid, Text } from '@chakra-ui/react'
import { memo, useContext, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Section } from '@/features/common/section/Section'
import { stepHistory } from '@/features/common/stepHistory'
import { describeWeight } from '@/features/editor/partWeight/describeWeight'
import {
  WeightFieldsContext,
  WeightOfferContext,
} from '@/features/editor/partWeight/partWeightContext'
import { useIsLeaving } from '@/features/editor/windows/useIsLeaving'
import { useIsWide } from '@/features/editor/windows/windowSize'
import { WeightField } from '@/features/editor/partWeight/WeightField'

// How thick the strokes of the selected part are.
export const PartWeightSection = memo(function PartWeightSection() {
  const { t } = useTranslation()
  const group = useRef<HTMLDivElement>(null)
  const current = {
    part: useContext(WeightFieldsContext),
    offer: useContext(WeightOfferContext),
  }
  // Stays with the rest of the tab until that goes.
  const isLeaving = useIsLeaving()
  const [kept, setKept] = useState(current)
  if (
    !isLeaving &&
    (kept.part !== current.part || kept.offer !== current.offer)
  ) {
    setKept(current)
  }
  const { part, offer } = isLeaving ? kept : current
  const change = offer?.kind === 'change' ? offer : null
  const isWide = useIsWide()
  if (!part?.key) return null
  const { hasFields, weight, target, issue } = part
  if (!hasFields && !change) return null

  const fieldOf = (axis: 'x' | 'y', label: string, name: string) => (
    <WeightField
      key={`${axis} ${part.key}`}
      label={label}
      name={name}
      value={target?.[axis] ?? weight![axis]}
      isPending={part.isPending}
      onShow={(value) =>
        part.show(
          weight!.has.x || weight!.has.y
            ? { [axis]: value }
            : { x: value, y: value }
        )
      }
      onSettle={part.settle}
      onCancel={part.cancel}
      onRefuse={part.refuse}
      onStepHistory={stepHistory}
    />
  )
  const note = issue
    ? t(`editor.partWeightIssue.${issue}`)
    : weight
      ? null
      : t('editor.partWeightUnknown')
  const status = (
    <Text
      role="status"
      fontSize="xs"
      textAlign={{ base: 'right', lg: 'left' }}
      mt={note && isWide ? 2 : 0}
      display={note ? undefined : 'none'}
    >
      {note}
    </Text>
  )

  return (
    <Section
      ref={group}
      tabIndex={-1}
      outline="none"
      role="group"
      aria-label={t('editor.partWeight')}
      title={t('editor.partWeight')}
      aside={
        <>
          {/* The keyboard of a phone covers what is below the fields. */}
          {isWide ? null : status}
          {offer?.kind === 'close' && !target && !(note && !isWide) ? (
            <Text fontSize="xs" color="mutedForeground">
              {t(`editor.partWeightClose.${offer.from}`)}
            </Text>
          ) : null}
        </>
      }
    >
      {hasFields && weight ? (
        <Grid templateColumns="repeat(2, minmax(0, 1fr))" gap={2}>
          {weight.has.x
            ? fieldOf(
                'x',
                t('editor.partWeightUpright'),
                t('editor.strokeWeightUprightName')
              )
            : null}
          {weight.has.y
            ? fieldOf(
                'y',
                t('editor.partWeightLevel'),
                t('editor.strokeWeightLevelName')
              )
            : null}
          {weight.has.x || weight.has.y
            ? null
            : fieldOf(
                'x',
                t('editor.partWeightSlanted'),
                t('editor.partWeight')
              )}
        </Grid>
      ) : null}
      {change ? (
        <Button
          size="sm"
          w="100%"
          mt={hasFields ? 2 : 0}
          variant="outline"
          title={t(`editor.partWeightHint.${change.from}`)}
          // Leaving a field would set its value first.
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            // The button goes away.
            if (document.activeElement === event.currentTarget) {
              group.current?.focus()
            }
            change.match(change.target)
          }}
        >
          {t(`editor.partWeightMatch.${change.from}`)}
          <Text as="span" fontFamily="mono" fontWeight="normal">
            {describeWeight(t, change.target)}
          </Text>
        </Button>
      ) : null}
      {isWide ? status : null}
    </Section>
  )
})
