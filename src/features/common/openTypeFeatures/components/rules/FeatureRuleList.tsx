import { Box, Button, Grid, HStack, Input, Stack, Text } from '@chakra-ui/react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Virtuoso } from 'react-virtuoso'
import type { FontData } from '@/domain'
import type {
  FeatureRecord,
  OpenTypeFeaturesState,
} from '@/lib/openTypeFeatures'
import { createIncompleteRuleCheck } from '@/lib/openTypeFeatures/incompleteRules'
import { RuleCard } from '@/features/common/openTypeFeatures/components/rules/RuleCard'
import { RuleContext } from '@/features/common/openTypeFeatures/components/rules/ruleContext'
import {
  addRuleToFeature,
  deleteLookupRule,
  type CreatableRuleKind,
} from '@/features/common/openTypeFeatures/utils/featureAuthoring'
import { updateLookupRule } from '@/features/common/openTypeFeatures/utils/ruleEditorState'
import {
  buildRuleSections,
  createRuleFilter,
  getAdvanceField,
  listAddableRuleKinds,
  listFeatureLookups,
  type RuleRow,
  type RuleSection,
} from '@/features/common/openTypeFeatures/utils/ruleList'

interface FeatureRuleListProps {
  feature: FeatureRecord
  fontData: FontData | null
  state: OpenTypeFeaturesState
  onStateChange: (next: OpenTypeFeaturesState) => void
}

type Line =
  | { key: string; section: RuleSection }
  | { key: string; rows: RuleRow[]; columns: number }

const FILTER_FROM = 12
const VIRTUALIZE_FROM = 40
const GAP = 8
const MIN_WIDTH: Partial<Record<RuleSection['kind'], number>> = {
  singleSubstitution: 230,
  singlePositioning: 260,
  pairPositioning: 300,
  markToBase: 380,
  markToMark: 380,
  markToLigature: 380,
  cursivePositioning: 230,
}
const ADD_LABELS: Record<CreatableRuleKind, string> = {
  singleSubstitution: 'projectControl.addRuleSingleSub',
  ligatureSubstitution: 'projectControl.addRuleLigature',
  pairPositioning: 'projectControl.addRulePair',
  singlePositioning: 'projectControl.addRuleSinglePos',
  contextualSubstitution: 'projectControl.addRuleContextual',
}
const KINDS_WITH_HINT = new Set<RuleSection['kind']>([
  'markToBase',
  'markToMark',
  'markToLigature',
  'cursivePositioning',
  'contextualSubstitution',
  'contextualPositioning',
  'reverseChainingSingleSubstitution',
])

const findScrollParent = (element: HTMLElement) => {
  let parent = element.parentElement
  while (
    parent &&
    !['auto', 'scroll'].includes(getComputedStyle(parent).overflowY)
  ) {
    parent = parent.parentElement
  }
  return parent
}

export function FeatureRuleList({
  feature,
  fontData,
  state,
  onStateChange,
}: FeatureRuleListProps) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  // New rules come first, or they would be out of sight below a long list.
  const [addedRuleIds, setAddedRuleIds] = useState<readonly string[]>([])
  const listRef = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<{
    scrollParent: HTMLElement | null
    width: number
  }>({ scrollParent: null, width: 0 })

  useLayoutEffect(() => {
    const element = listRef.current
    if (!element) {
      return
    }
    const measure = () =>
      setLayout((current) =>
        current.width === element.clientWidth
          ? current
          : {
              scrollParent: findScrollParent(element),
              width: element.clientWidth,
            }
      )
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const context = useMemo(
    () => ({
      advanceField: getAdvanceField(feature.tag),
      classById: new Map(state.glyphClasses.map((item) => [item.id, item])),
      fontData,
      state,
      onStateChange,
      isIncomplete: createIncompleteRuleCheck(state),
    }),
    [feature.tag, fontData, onStateChange, state]
  )
  const { addedRows, sections, total } = useMemo(() => {
    const all = buildRuleSections(state, feature)
    const isAdded = new Set(addedRuleIds)
    const accepts = createRuleFilter(state, fontData, query)
    return {
      total: all.reduce((sum, section) => sum + section.rows.length, 0),
      addedRows: all
        .flatMap(({ languages, rows }) =>
          rows.map((row) => ({ ...row, languages }))
        )
        .filter((row) => isAdded.has(row.rule.id))
        .sort(
          (left, right) =>
            addedRuleIds.indexOf(left.rule.id) -
            addedRuleIds.indexOf(right.rule.id)
        ),
      sections: all
        .map((section) => ({
          ...section,
          rows: section.rows.filter(
            (row) => !isAdded.has(row.rule.id) && accepts(row)
          ),
        }))
        .filter((section) => section.rows.length > 0),
    }
  }, [addedRuleIds, feature, fontData, query, state])
  const shownCount = sections.reduce((sum, { rows }) => sum + rows.length, 0)

  const hasUnreadableRules = listFeatureLookups(state, feature).some(
    (lookup) => !lookup.editable && lookup.rules.length === 0
  )

  const lines = useMemo(() => {
    const result: Line[] = []
    for (const section of sections) {
      if (
        sections.length > 1 ||
        section.languages ||
        KINDS_WITH_HINT.has(section.kind)
      ) {
        result.push({ key: section.key, section })
      }
      const minWidth = MIN_WIDTH[section.kind]
      const columns = minWidth
        ? Math.max(1, Math.floor((layout.width + GAP) / (minWidth + GAP)))
        : 1
      for (let index = 0; index < section.rows.length; index += columns) {
        const rows = section.rows.slice(index, index + columns)
        result.push({ key: rows[0]!.key, rows, columns })
      }
    }
    return result
  }, [layout.width, sections])

  const renderRow = ({ key, lookup, rule }: RuleRow) => (
    <RuleCard
      key={key}
      lookupId={lookup.id}
      rule={rule}
      onChange={
        lookup.editable
          ? (next) => onStateChange(updateLookupRule(state, lookup.id, next))
          : undefined
      }
      onDelete={
        lookup.editable
          ? () => onStateChange(deleteLookupRule(state, lookup.id, rule.id))
          : undefined
      }
    />
  )
  const renderLine = (line: Line) =>
    'section' in line ? (
      <HStack gap={2} pt={2} pb={2} wrap="wrap">
        <Text fontSize="sm" fontWeight="900">
          {t(`featureWorkspace.ruleKinds.${line.section.kind}`)}
        </Text>
        {line.section.languages ? (
          <Text fontSize="xs" fontFamily="mono" color="mutedForeground">
            {line.section.languages}
          </Text>
        ) : null}
        {KINDS_WITH_HINT.has(line.section.kind) ? (
          <Text fontSize="xs" color="mutedForeground">
            {t(
              /^(mark|cursive)/.test(line.section.kind)
                ? 'featureWorkspace.anchorRulesHint'
                : 'featureWorkspace.contextRulesHint'
            )}
          </Text>
        ) : null}
      </HStack>
    ) : (
      <Grid
        templateColumns={`repeat(${line.columns}, minmax(0, 1fr))`}
        gap={`${GAP}px`}
        pb={`${GAP}px`}
      >
        {line.rows.map(renderRow)}
      </Grid>
    )

  return (
    <RuleContext value={context}>
      <Stack gap={3}>
        <HStack gap={2} wrap="wrap">
          {listAddableRuleKinds(state, feature).map((kind) => (
            <Button
              key={kind}
              size="sm"
              variant="outline"
              onClick={() => {
                const added = addRuleToFeature(state, feature, kind)
                setAddedRuleIds((current) => [added.ruleId, ...current])
                onStateChange(added.state)
              }}
            >
              {t(ADD_LABELS[kind])}
            </Button>
          ))}
          {total >= FILTER_FROM || query ? (
            <Input
              size="sm"
              type="search"
              flex="1 1 180px"
              maxW="280px"
              value={query}
              placeholder={t('projectControl.ruleTableFilter')}
              aria-label={t('projectControl.ruleTableFilter')}
              onChange={(event) => setQuery(event.target.value)}
            />
          ) : null}
          {query.trim() ? (
            <Text fontSize="xs" color="mutedForeground">
              {t('projectControl.ruleCount', { count: shownCount })}
            </Text>
          ) : null}
        </HStack>

        {hasUnreadableRules ? (
          <Text fontSize="sm" color="mutedForeground">
            {t('featureWorkspace.unreadableRules')}
          </Text>
        ) : total === 0 ? (
          <Text fontSize="sm" color="mutedForeground">
            {t('featureWorkspace.noRulesYet')}
          </Text>
        ) : null}
        {addedRows.length > 0 ? (
          <Stack gap={2}>
            {addedRows.map((row) => (
              <Box key={row.key}>
                {row.languages ? (
                  <Text
                    fontSize="xs"
                    fontFamily="mono"
                    color="mutedForeground"
                    pb={1}
                  >
                    {row.languages}
                  </Text>
                ) : null}
                {renderRow(row)}
              </Box>
            ))}
          </Stack>
        ) : null}
        <Box ref={listRef}>
          {shownCount > VIRTUALIZE_FROM && layout.scrollParent ? (
            <Virtuoso
              customScrollParent={layout.scrollParent}
              data={lines}
              computeItemKey={(_, line) => line.key}
              itemContent={(_, line) => renderLine(line)}
            />
          ) : (
            lines.map((line) => <Box key={line.key}>{renderLine(line)}</Box>)
          )}
        </Box>
      </Stack>
    </RuleContext>
  )
}
