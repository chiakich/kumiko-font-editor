import { Grid, GridItem, HStack, IconButton, Text } from '@chakra-ui/react'
import { Tooltip } from '@/components/ui/tooltip'
import { Intersect, Cut, Substract, Union } from 'iconoir-react'
import type { PathBooleanOperation } from '@/lib/pathBooleanOperations'
import { SteppedNumberInput } from '@/features/common/transform/components/SteppedNumberInput'
import { OriginPicker } from '@/features/common/transform/components/TransformPanelSections'
import type {
  TransformField,
  TransformOrigin,
} from '@/features/common/transform/utils/transformGeometry'
import { useTranslation } from 'react-i18next'

interface BoundsFieldsProps {
  focusedField: TransformField | null
  draftValue: string
  values: Record<TransformField, string>
  isDisabled: boolean
  onFocus: (field: TransformField) => void
  onFieldChange: (field: TransformField, value: string) => void
  onBlur: (field: TransformField) => void
  onStep: (field: TransformField, delta: number) => void
}

interface TransformFrameControlsProps extends Omit<
  BoundsFieldsProps,
  'isDisabled' | 'values'
> {
  origin: TransformOrigin
  isDisabled: boolean
  onOriginChange: (origin: TransformOrigin) => void
  boundsValues: Record<TransformField, string>
}

interface PathOpsControlsProps {
  canApply: boolean
  selectedClosedPathIds: string[]
  onPathOperation: (operation: PathBooleanOperation, pathIds: string[]) => void
}

const pathActions: Array<{
  icon: typeof Union
  label: 'union' | 'subtract' | 'intersect' | 'divide'
  operation: PathBooleanOperation
}> = [
  { icon: Union, label: 'union', operation: 'union' },
  { icon: Substract, label: 'subtract', operation: 'subtract' },
  { icon: Intersect, label: 'intersect', operation: 'intersect' },
  { icon: Cut, label: 'divide', operation: 'divide' },
]

export function TransformFrameControls({
  origin,
  isDisabled,
  onOriginChange,
  focusedField,
  draftValue,
  boundsValues,
  onFocus,
  onFieldChange,
  onBlur,
  onStep,
}: TransformFrameControlsProps) {
  return (
    <HStack align="start" gap={4}>
      <OriginPicker
        origin={origin}
        isDisabled={isDisabled}
        onOriginChange={onOriginChange}
      />
      <BoundsFields
        focusedField={focusedField}
        draftValue={draftValue}
        values={boundsValues}
        isDisabled={isDisabled}
        onFocus={onFocus}
        onFieldChange={onFieldChange}
        onBlur={onBlur}
        onStep={onStep}
      />
    </HStack>
  )
}

function BoundsFields({
  focusedField,
  draftValue,
  values,
  isDisabled,
  onFocus,
  onFieldChange,
  onBlur,
  onStep,
}: BoundsFieldsProps) {
  const { t } = useTranslation()
  return (
    <Grid templateColumns="repeat(2, minmax(0, 1fr))" gap={2} flex="1">
      {(
        [
          ['x', 'X'],
          ['y', 'Y'],
          ['width', t('editor.fieldWidth')],
          ['height', t('editor.fieldHeight')],
        ] as const
      ).map(([field, label]) => (
        <GridItem key={field}>
          <Text fontSize="xs" color="mutedForeground" mb={1}>
            {label}
          </Text>
          <SteppedNumberInput
            label={label}
            value={focusedField === field ? draftValue : values[field]}
            isDisabled={isDisabled}
            onFocus={() => onFocus(field)}
            onChange={(value) => onFieldChange(field, value)}
            onBlur={() => onBlur(field)}
            onStep={(delta) => onStep(field, delta)}
          />
        </GridItem>
      ))}
    </Grid>
  )
}

export function PathOpsControls({
  canApply,
  selectedClosedPathIds,
  onPathOperation,
}: PathOpsControlsProps) {
  const { t } = useTranslation()

  return (
    <>
      <Grid templateColumns="repeat(4, minmax(0, 1fr))" gap={2}>
        {pathActions.map(({ icon: Icon, label, operation }) => (
          <Tooltip key={label} content={t(`editor.combining.${label}`)}>
            <IconButton
              aria-label={t(`editor.combining.${label}`)}
              size="sm"
              variant="outline"
              disabled={!canApply}
              onClick={() => onPathOperation(operation, selectedClosedPathIds)}
            >
              <Icon width={16} height={16} />
            </IconButton>
          </Tooltip>
        ))}
      </Grid>
      {canApply ? null : (
        <Text mt={2} fontSize="xs" color="mutedForeground">
          {t('editor.combineHint')}
        </Text>
      )}
    </>
  )
}
