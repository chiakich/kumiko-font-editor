import { Flex, Text } from '@chakra-ui/react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GlyphData } from '@/domain'
import { BarButton } from '@/features/editor/canvas/workspace/components/BarButton'
import { stepHistory } from '@/features/common/stepHistory'
import { keyOfPart } from '@/features/editor/partWeight/partWeightEdit'
import { usePartWeight } from '@/features/editor/partWeight/usePartWeight'
import { WeightField } from '@/features/editor/partWeight/WeightField'
import type { WeightTarget } from '@/lib/components/partWeight/changePartWeight'

interface PartWeightControlsProps {
  glyph: GlyphData
  selectedNodeIds: string[]
}

export function PartWeightControls({
  glyph,
  selectedNodeIds,
}: PartWeightControlsProps) {
  const { t } = useTranslation()
  const [matches, setMatches] = useState(0)
  const group = useRef<HTMLDivElement>(null)
  const part = usePartWeight(glyph, selectedNodeIds)
  const { now, weight, offer, target, issue } = part
  if (!now) return null

  // The weights of strokes alone are in their own bar.
  const hasFields = now.contours.length > 0
  if (!hasFields && offer?.kind !== 'change') return null

  const fieldOf = (axis: 'x' | 'y', label: string, name: string) => (
    <WeightField
      // Another selection or the button drops what was typed.
      key={`${axis} ${matches} ${keyOfPart(now)}`}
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
      onStepHistory={stepHistory}
    />
  )
  const describe = ({ x, y }: WeightTarget) =>
    [
      ...(x === undefined ? [] : [`${t('editor.strokeWeightUpright')} ${x}`]),
      ...(y === undefined ? [] : [`${t('editor.strokeWeightLevel')} ${y}`]),
    ].join('　')

  return (
    <Flex direction="column" align="center" gap={1}>
      <Flex
        ref={group}
        tabIndex={-1}
        outline="none"
        role="group"
        aria-label={t('editor.partWeight')}
        align="center"
        justify="center"
        wrap="wrap"
        columnGap={3}
        rowGap={1}
      >
        {hasFields && weight ? (
          <Flex align="center" gap={2}>
            {weight.has.x
              ? fieldOf(
                  'x',
                  t('editor.strokeWeightUpright'),
                  t('editor.strokeWeightUprightName')
                )
              : null}
            {weight.has.y
              ? fieldOf(
                  'y',
                  t('editor.strokeWeightLevel'),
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
          </Flex>
        ) : null}
        {offer?.kind === 'change' ? (
          <BarButton
            title={t(`editor.partWeightHint.${offer.from}`)}
            // Leaving a field would set its value first.
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              // The button goes away.
              if (document.activeElement === event.currentTarget) {
                group.current?.focus()
              }
              setMatches(matches + 1)
              part.match(offer.target)
            }}
          >
            {t(`editor.partWeightMatch.${offer.from}`)}
            <Text as="span" fontFamily="mono" fontWeight="normal">
              {describe(offer.target)}
            </Text>
          </BarButton>
        ) : null}
        {offer?.kind === 'close' && !target ? (
          <Text fontSize="xs" color="whiteAlpha.700">
            {t(`editor.partWeightClose.${offer.from}`)}
          </Text>
        ) : null}
      </Flex>
      <Text
        role="status"
        fontSize="xs"
        textAlign="center"
        display={issue || !weight ? undefined : 'none'}
      >
        {issue
          ? t(`editor.partWeightIssue.${issue}`)
          : weight
            ? null
            : t('editor.partWeightUnknown')}
      </Text>
    </Flex>
  )
}
