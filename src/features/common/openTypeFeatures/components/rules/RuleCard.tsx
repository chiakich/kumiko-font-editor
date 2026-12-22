import {
  Badge,
  Box,
  Button,
  HStack,
  IconButton,
  Input,
  Text,
} from '@chakra-ui/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  ContextualRule,
  GlyphSelector,
  LigatureSubstitutionRule,
  ReverseChainingSingleSubstitutionRule,
  Rule,
  ValueRecord,
} from '@/lib/openTypeFeatures'
import { isValidGlyphName } from '@/lib/openTypeFeatures/validationNames'
import { toaster } from '@/components/ui/toaster'
import { useLatestRef } from '@/hooks/useLatestRef'
import { createLigatureGlyph } from '@/features/common/openTypeFeatures/utils/createDerivedGlyph'
import { GlyphTile } from '@/features/common/openTypeFeatures/components/rules/GlyphTile'
import { useRuleContext } from '@/features/common/openTypeFeatures/components/rules/ruleContext'
import {
  canEditContextInput,
  getHelperReplacement,
  setContextInput,
} from '@/features/common/openTypeFeatures/utils/contextRuleEdit'
import {
  getContextReplacement,
  getSampleGlyph,
} from '@/features/common/openTypeFeatures/utils/ruleList'
import {
  getValueRecordFieldText,
  updateValueRecordField,
  type ValueRecordField,
} from '@/features/common/openTypeFeatures/utils/valueRecordState'

type ChangeRule = (next: Rule) => void

const VALUE_FIELDS: ValueRecordField[] = [
  'xAdvance',
  'yAdvance',
  'xPlacement',
  'yPlacement',
]
const MAX_MARKS = 4

const toSelector = (glyph: string): GlyphSelector => ({ kind: 'glyph', glyph })

function Symbol({ children }: { children: string }) {
  return (
    <Text color="mutedForeground" flexShrink={0} aria-hidden>
      {children}
    </Text>
  )
}

function ValueFields({
  value,
  label,
  isPair = false,
  onChange,
}: {
  value: ValueRecord | undefined
  label?: string
  isPair?: boolean
  onChange?: (next: ValueRecord) => void
}) {
  const { t } = useTranslation()
  const { advanceField } = useRuleContext()
  const [showsAll, setShowsAll] = useState(false)
  const fields = VALUE_FIELDS.filter(
    (field) => showsAll || field === advanceField || (value?.[field] ?? 0) !== 0
  )
  const getFieldName = (field: ValueRecordField) =>
    t(
      isPair && field === advanceField
        ? 'featureWorkspace.valueFields.pair'
        : `featureWorkspace.valueFields.${field}`
    )
  return (
    <HStack gap={2} wrap="wrap" align="flex-end">
      {label ? (
        <Text fontSize="xs" color="mutedForeground" lineHeight="24px">
          {label}
        </Text>
      ) : null}
      {fields.map((field) => (
        <Box key={field}>
          <Text fontSize="2xs" color="mutedForeground">
            {getFieldName(field)}
          </Text>
          <Input
            key={getValueRecordFieldText(value, field)}
            size="2xs"
            width="64px"
            fontFamily="mono"
            textAlign="right"
            defaultValue={getValueRecordFieldText(value, field) || '0'}
            readOnly={!onChange}
            aria-label={`${label ?? ''}${getFieldName(field)}`}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.currentTarget.blur()
              }
            }}
            onBlur={(event) => {
              const text = event.target.value.trim()
              const isValid = text !== '' && Number.isFinite(Number(text))
              if (!isValid) {
                event.target.value = getValueRecordFieldText(value, field)
              } else if (Number(text) !== (value?.[field] ?? 0)) {
                onChange?.(updateValueRecordField(value, field, text) ?? {})
              }
            }}
          />
        </Box>
      ))}
      {onChange && fields.length < VALUE_FIELDS.length ? (
        <Button
          size="2xs"
          variant="ghost"
          color="mutedForeground"
          aria-label={t('featureWorkspace.moreValueFields')}
          title={t('featureWorkspace.moreValueFields')}
          onClick={() => setShowsAll(true)}
        >
          ⋯
        </Button>
      ) : null}
    </HStack>
  )
}

function GlyphSequence({
  glyphs,
  label,
  onChange,
}: {
  glyphs: string[]
  label: string
  onChange?: (next: string[]) => void
}) {
  const { t } = useTranslation()
  return (
    <>
      {glyphs.map((glyph, index) => (
        <GlyphTile
          key={index}
          value={toSelector(glyph)}
          label={label}
          onChange={
            onChange &&
            ((next) => {
              if (next.kind === 'glyph') {
                onChange(glyphs.with(index, next.glyph))
              }
            })
          }
          onRemove={onChange && (() => onChange(glyphs.toSpliced(index, 1)))}
        />
      ))}
      {onChange ? (
        <GlyphTile
          isCompact={glyphs.length > 0}
          value={toSelector('')}
          label={`${label}・${t('featureWorkspace.addGlyph')}`}
          onChange={(next) => {
            if (next.kind === 'glyph') {
              onChange([...glyphs, next.glyph])
            }
          }}
        />
      ) : null}
    </>
  )
}

function ContextTiles({
  selectors,
  label,
  isBefore = false,
  onChange,
}: {
  selectors: GlyphSelector[]
  label: string
  isBefore?: boolean
  onChange?: (next: GlyphSelector[]) => void
}) {
  const { t } = useTranslation()
  const addTile = onChange ? (
    <GlyphTile
      acceptsClasses
      isCompact
      value={toSelector('')}
      label={`${label}・${t('featureWorkspace.addGlyph')}`}
      onChange={(next) =>
        onChange(isBefore ? [next, ...selectors] : [...selectors, next])
      }
    />
  ) : null
  return (
    <>
      {isBefore ? addTile : null}
      {selectors.map((selector, index) => (
        <GlyphTile
          key={index}
          acceptsClasses
          isDimmed
          value={selector}
          label={label}
          onChange={
            onChange && ((next) => onChange(selectors.with(index, next)))
          }
          onRemove={onChange && (() => onChange(selectors.toSpliced(index, 1)))}
        />
      ))}
      {isBefore ? null : addTile}
    </>
  )
}

function ContextRule({
  lookupId,
  rule,
  onChange,
}: {
  lookupId: string
  rule: ContextualRule | ReverseChainingSingleSubstitutionRule
  onChange?: ChangeRule
}) {
  const { t } = useTranslation()
  const { fontData, state, onStateChange } = useRuleContext()
  const inputs =
    rule.kind === 'reverseChainingSingleSubstitution'
      ? [
          {
            selector: rule.target,
            replacement: rule.replacement as string | null,
            edit:
              onChange &&
              ((target: GlyphSelector, replacement: string | null) =>
                onChange({ ...rule, target, replacement: replacement ?? '' })),
          },
        ]
      : rule.input.map((input, index) => ({
          selector: input.selector,
          replacement:
            getHelperReplacement(state, input) ??
            getContextReplacement(
              input,
              getSampleGlyph(input.selector, state, fontData),
              state
            ),
          edit:
            onChange && canEditContextInput(state, rule, input)
              ? (selector: GlyphSelector, replacement: string | null) =>
                  onStateChange(
                    setContextInput(
                      state,
                      lookupId,
                      rule,
                      index,
                      selector,
                      replacement
                    )
                  )
              : undefined,
        }))
  const isException =
    rule.kind !== 'reverseChainingSingleSubstitution' &&
    rule.input.every((input) => !input.lookupIds?.length)
  const hasResult = inputs.some(({ replacement, edit }) => replacement || edit)
  return (
    <>
      <ContextTiles
        isBefore
        selectors={rule.backtrack}
        label={t('featureWorkspace.contextBefore')}
        onChange={onChange && ((backtrack) => onChange({ ...rule, backtrack }))}
      />
      {inputs.map(({ selector, replacement, edit }, index) => (
        <GlyphTile
          key={index}
          acceptsClasses
          isMarked
          value={selector}
          label={t('projectControl.ruleTarget')}
          onChange={edit && ((next) => edit(next, replacement))}
        />
      ))}
      <ContextTiles
        selectors={rule.lookahead}
        label={t('featureWorkspace.contextAfter')}
        onChange={onChange && ((lookahead) => onChange({ ...rule, lookahead }))}
      />
      {hasResult ? (
        <>
          <Symbol>→</Symbol>
          {inputs.map(({ selector, replacement, edit }, index) => (
            <GlyphTile
              key={index}
              value={
                replacement || (edit && inputs.length === 1)
                  ? toSelector(replacement ?? '')
                  : selector
              }
              label={t('projectControl.ruleReplacement')}
              onChange={
                edit &&
                ((next) => {
                  if (next.kind === 'glyph') {
                    edit(selector, next.glyph)
                  }
                })
              }
            />
          ))}
        </>
      ) : null}
      {isException && rule.backtrack.length + rule.lookahead.length > 0 ? (
        <Badge variant="outline">
          {t('featureWorkspace.contextException')}
        </Badge>
      ) : !hasResult ? (
        <Badge variant="outline">
          {t(
            rule.kind === 'contextualPositioning'
              ? 'featureWorkspace.contextMoves'
              : 'featureWorkspace.contextReplaces'
          )}
        </Badge>
      ) : null}
    </>
  )
}

function MarkTiles({ markClassIds }: { markClassIds: string[] }) {
  const { t } = useTranslation()
  const { state } = useRuleContext()
  const marks = state.markClasses
    .filter((markClass) => markClassIds.includes(markClass.id))
    .flatMap((markClass) => markClass.marks.map((mark) => mark.glyph))
  return (
    <>
      <Symbol>＋</Symbol>
      {marks.slice(0, MAX_MARKS).map((glyph) => (
        <GlyphTile
          key={glyph}
          value={toSelector(glyph)}
          label={t('featureWorkspace.markGlyph')}
        />
      ))}
      {marks.length > MAX_MARKS ? (
        <Text fontSize="xs" color="mutedForeground" fontFamily="mono">
          +{marks.length - MAX_MARKS}
        </Text>
      ) : null}
    </>
  )
}

// Offers the outlines of the parts as a start while the ligature is not drawn.
function ComposeLigatureButton({
  rule,
  onChange,
}: {
  rule: LigatureSubstitutionRule
  onChange: ChangeRule
}) {
  const { t } = useTranslation()
  const { fontData } = useRuleContext()
  const [isCreating, setIsCreating] = useState(false)
  const latestRef = useLatestRef({ rule, onChange })
  const name = rule.replacement || rule.components.join('_')
  if (
    !fontData ||
    fontData.glyphs[rule.replacement] ||
    rule.components.length < 2 ||
    !rule.components.every((glyphId) => fontData.glyphs[glyphId]) ||
    !isValidGlyphName(name)
  ) {
    return null
  }
  const compose = async () => {
    setIsCreating(true)
    try {
      if (
        fontData.glyphs[name] ||
        (await createLigatureGlyph(rule.components, name))
      ) {
        const latest = latestRef.current
        if (
          latest?.rule.replacement === rule.replacement &&
          latest.rule.components.join() === rule.components.join()
        ) {
          latest.onChange({ ...latest.rule, replacement: name })
        }
        return
      }
      throw new Error('The parts have no outlines.')
    } catch (error) {
      console.warn('Unable to compose the ligature.', error)
      toaster.create({
        title: t('projectControl.glyphPickerVariantFailed'),
        type: 'error',
        duration: 3600,
        closable: true,
      })
    } finally {
      setIsCreating(false)
    }
  }
  return (
    <Button
      size="2xs"
      variant="outline"
      loading={isCreating}
      onClick={() => void compose()}
    >
      {t(
        fontData.glyphs[name]
          ? 'featureWorkspace.useGlyph'
          : 'featureWorkspace.composeGlyph',
        { glyph: name }
      )}
    </Button>
  )
}

function RuleBody({
  lookupId,
  rule,
  onChange,
}: {
  lookupId: string
  rule: Rule
  onChange?: ChangeRule
}) {
  const { t } = useTranslation()
  const target = t('projectControl.ruleTarget')
  const replacement = t('projectControl.ruleReplacement')
  switch (rule.kind) {
    case 'singleSubstitution':
      return (
        <>
          <GlyphTile
            value={rule.target}
            label={target}
            acceptsClasses
            onChange={
              onChange && ((next) => onChange({ ...rule, target: next }))
            }
          />
          <Symbol>→</Symbol>
          <GlyphTile
            value={toSelector(rule.replacement)}
            label={replacement}
            onChange={
              onChange &&
              ((next) => {
                if (next.kind === 'glyph') {
                  onChange({ ...rule, replacement: next.glyph })
                }
              })
            }
          />
        </>
      )
    case 'ligatureSubstitution':
      return (
        <>
          <GlyphSequence
            glyphs={rule.components}
            label={t('projectControl.ruleComponents')}
            onChange={
              onChange && ((components) => onChange({ ...rule, components }))
            }
          />
          <Symbol>→</Symbol>
          <GlyphTile
            value={toSelector(rule.replacement)}
            label={replacement}
            onChange={
              onChange &&
              ((next) => {
                if (next.kind === 'glyph') {
                  onChange({ ...rule, replacement: next.glyph })
                }
              })
            }
          />
          {onChange ? (
            <ComposeLigatureButton rule={rule} onChange={onChange} />
          ) : null}
        </>
      )
    case 'multipleSubstitution':
      return (
        <>
          <GlyphTile value={toSelector(rule.target)} label={target} />
          <Symbol>→</Symbol>
          <GlyphSequence
            glyphs={rule.replacement}
            label={replacement}
            onChange={
              onChange && ((next) => onChange({ ...rule, replacement: next }))
            }
          />
        </>
      )
    case 'alternateSubstitution':
      return (
        <>
          <GlyphTile value={toSelector(rule.target)} label={target} />
          <Symbol>→</Symbol>
          <GlyphSequence
            glyphs={rule.alternates}
            label={replacement}
            onChange={
              onChange && ((alternates) => onChange({ ...rule, alternates }))
            }
          />
        </>
      )
    case 'pairPositioning':
      return (
        <>
          <GlyphTile
            value={rule.left}
            label={t('projectControl.ruleLeft')}
            acceptsClasses
            onChange={onChange && ((left) => onChange({ ...rule, left }))}
          />
          <GlyphTile
            value={rule.right}
            label={t('projectControl.ruleRight')}
            acceptsClasses
            onChange={onChange && ((right) => onChange({ ...rule, right }))}
          />
          <ValueFields
            isPair
            value={rule.firstValue}
            onChange={
              onChange && ((firstValue) => onChange({ ...rule, firstValue }))
            }
          />
          {rule.secondValue ? (
            <ValueFields
              value={rule.secondValue}
              label={t('projectControl.ruleRight')}
              onChange={
                onChange &&
                ((secondValue) => onChange({ ...rule, secondValue }))
              }
            />
          ) : null}
        </>
      )
    case 'singlePositioning':
      return (
        <>
          <GlyphTile
            value={rule.target}
            label={target}
            acceptsClasses
            onChange={
              onChange && ((next) => onChange({ ...rule, target: next }))
            }
          />
          <ValueFields
            value={rule.value}
            onChange={onChange && ((value) => onChange({ ...rule, value }))}
          />
        </>
      )
    case 'contextualSubstitution':
    case 'contextualPositioning':
    case 'reverseChainingSingleSubstitution':
      return <ContextRule lookupId={lookupId} rule={rule} onChange={onChange} />
    case 'markToBase':
    case 'markToMark':
      return (
        <>
          <GlyphTile
            value={
              rule.kind === 'markToBase' ? rule.baseGlyphs : rule.baseMarks
            }
            label={t('featureWorkspace.baseGlyph')}
          />
          <MarkTiles markClassIds={Object.keys(rule.anchors)} />
        </>
      )
    case 'markToLigature':
      return (
        <>
          <GlyphTile
            value={rule.ligatures}
            label={t('featureWorkspace.baseGlyph')}
          />
          <MarkTiles
            markClassIds={rule.componentAnchors.flatMap(Object.keys)}
          />
        </>
      )
    case 'cursivePositioning':
      return (
        <GlyphTile
          value={rule.glyphs}
          label={t('featureWorkspace.baseGlyph')}
        />
      )
  }
}

export function RuleCard({
  lookupId,
  rule,
  onChange,
  onDelete,
}: {
  lookupId: string
  rule: Rule
  onChange?: ChangeRule
  onDelete?: () => void
}) {
  const { t } = useTranslation()
  const { isIncomplete } = useRuleContext()
  return (
    <HStack
      role="group"
      align="flex-start"
      gap={0}
      h="100%"
      bg="card"
      borderRadius="sm"
      p={2}
      minW={0}
    >
      <HStack flex={1} minW={0} gap={2} wrap="wrap">
        <RuleBody lookupId={lookupId} rule={rule} onChange={onChange} />
        {isIncomplete(rule) ? (
          <Badge variant="outline" colorPalette="orange">
            {t('featureWorkspace.ruleIncomplete')}
          </Badge>
        ) : null}
      </HStack>
      {onDelete ? (
        <IconButton
          size="2xs"
          variant="ghost"
          color="mutedForeground"
          aria-label={t('projectControl.ruleDelete')}
          onClick={onDelete}
        >
          ×
        </IconButton>
      ) : null}
    </HStack>
  )
}
