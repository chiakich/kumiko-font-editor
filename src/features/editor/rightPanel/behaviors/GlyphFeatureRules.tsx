import {
  Badge,
  Box,
  Button,
  chakra,
  HStack,
  Menu,
  Portal,
  Stack,
  Text,
} from '@chakra-ui/react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FontData } from '@/domain'
import { getGlyphUnicodeChar } from '@/lib/glyph/glyphUnicode'
import type {
  OpenTypeFeaturesState,
  PairPositioningRule,
} from '@/lib/openTypeFeatures'
import { createIncompleteRuleCheck } from '@/lib/openTypeFeatures/incompleteRules'
import { RuleCard } from '@/features/common/openTypeFeatures/components/rules/RuleCard'
import { RuleContext } from '@/features/common/openTypeFeatures/components/rules/ruleContext'
import { deleteLookupRule } from '@/features/common/openTypeFeatures/utils/featureAuthoring'
import { isFeatureTagEnabled } from '@/features/common/openTypeFeatures/utils/featureEnablement'
import { getFeatureName } from '@/features/common/openTypeFeatures/utils/featureName'
import {
  addGlyphToFeature,
  addPairException,
  isSharedPair,
  listGlyphFeatures,
  listTagsForGlyph,
  listUnsearchableTags,
  type GlyphFeature,
} from '@/features/common/openTypeFeatures/utils/glyphRules'
import { updateLookupRule } from '@/features/common/openTypeFeatures/utils/ruleEditorState'
import {
  describeLanguages,
  getAdvanceField,
  getSampleGlyph,
  type RuleRow,
} from '@/features/common/openTypeFeatures/utils/ruleList'
import { useStore } from '@/store'

interface GlyphFeatureRulesProps {
  fontData: FontData
  glyphId: string
  state: OpenTypeFeaturesState
  onStateChange: (next: OpenTypeFeaturesState) => void
  onRuleDeleted: (next: OpenTypeFeaturesState, row: RuleRow) => void
}

const PAGE_SIZE = 4

function FeatureSection({
  addedRuleIds,
  fontData,
  glyphFeature: { feature, rows },
  glyphId,
  state,
  onAdded,
  onRuleDeleted,
  onStateChange,
}: GlyphFeatureRulesProps & {
  addedRuleIds: readonly string[]
  glyphFeature: GlyphFeature
  onAdded: (ruleId: string) => void
}) {
  const { t } = useTranslation()
  const requestFeatureWorkspace = useStore(
    (store) => store.requestFeatureWorkspace
  )
  const [shownCount, setShownCount] = useState(PAGE_SIZE)
  const context = useMemo(
    () => ({
      advanceField: getAdvanceField(feature.tag),
      classById: new Map(state.glyphClasses.map((item) => [item.id, item])),
      focusGlyphId: glyphId,
      fontData,
      state,
      onStateChange,
      isIncomplete: createIncompleteRuleCheck(state),
    }),
    [feature.tag, fontData, glyphId, onStateChange, state]
  )
  const setEditorTextState = useStore((store) => store.setEditorTextState)
  const showPair = (rule: PairPositioningRule) => {
    const glyphIds = [rule.left, rule.right].map((selector) =>
      context.classById
        .get(selector.kind === 'class' ? selector.classId : '')
        ?.glyphs.includes(glyphId)
        ? glyphId
        : getSampleGlyph(selector, state, fontData)
    )
    if (
      !glyphIds.every((id): id is string => Boolean(id && fontData.glyphs[id]))
    ) {
      return
    }
    const text = glyphIds
      .map((id) => getGlyphUnicodeChar(fontData.glyphs[id]) ?? '')
      .join('')
    setEditorTextState(
      text,
      glyphIds,
      2,
      Math.max(0, glyphIds.indexOf(glyphId))
    )
  }
  const isAdded = ({ rule }: RuleRow) => addedRuleIds.includes(rule.id)
  const ordered = [
    ...rows.filter(isAdded),
    ...rows.filter((row) => !isAdded(row)),
  ]
  const hiddenCount = rows.length - shownCount

  return (
    <Stack gap={2}>
      <HStack gap={2}>
        <chakra.button
          type="button"
          display="flex"
          alignItems="baseline"
          gap={2}
          minW={0}
          cursor="pointer"
          _hover={{ textDecoration: 'underline' }}
          title={t('editor.openInFeatureWorkspace')}
          onClick={() =>
            requestFeatureWorkspace({ kind: 'feature', tag: feature.tag })
          }
        >
          <Text as="span" fontSize="sm" fontWeight="900" lineClamp={1}>
            {getFeatureName(t, feature.tag)}
          </Text>
          <Text
            as="span"
            fontSize="xs"
            fontFamily="mono"
            color="mutedForeground"
          >
            {feature.tag}
          </Text>
        </chakra.button>
        {isFeatureTagEnabled(state, feature.tag) ? null : (
          <Badge variant="outline">{t('featureWorkspace.notExported')}</Badge>
        )}
      </HStack>
      <RuleContext value={context}>
        {ordered.slice(0, shownCount).map((row) => {
          const { lookup, rule } = row
          const languages = describeLanguages(feature, lookup.id)
          return (
            <Box key={row.key}>
              {languages ? (
                <Text fontSize="xs" fontFamily="mono" color="mutedForeground">
                  {languages}
                </Text>
              ) : null}
              <RuleCard
                lookupId={lookup.id}
                rule={rule}
                onChange={
                  lookup.editable
                    ? (next) =>
                        onStateChange(updateLookupRule(state, lookup.id, next))
                    : undefined
                }
                onDelete={
                  lookup.editable
                    ? () =>
                        onRuleDeleted(
                          deleteLookupRule(state, lookup.id, rule.id),
                          row
                        )
                    : undefined
                }
              />
              {rule.kind === 'pairPositioning' ? (
                <Button
                  size="2xs"
                  variant="ghost"
                  onClick={() => showPair(rule)}
                >
                  {t('editor.showPairOnCanvas')}
                </Button>
              ) : null}
              {lookup.editable && isSharedPair(state, rule, glyphId) ? (
                <Button
                  size="2xs"
                  variant="ghost"
                  onClick={() => {
                    const added = addPairException(
                      state,
                      fontData,
                      row,
                      rule,
                      glyphId
                    )
                    onAdded(added.ruleId)
                    onStateChange(added.state)
                  }}
                >
                  {t('editor.addPairException')}
                </Button>
              ) : null}
            </Box>
          )
        })}
      </RuleContext>
      {hiddenCount > 0 ? (
        <Button
          size="2xs"
          variant="ghost"
          alignSelf="flex-start"
          onClick={() => setShownCount((count) => count + PAGE_SIZE * 4)}
        >
          {t('editor.showMoreRules', { count: hiddenCount })}
        </Button>
      ) : null}
    </Stack>
  )
}

export function GlyphFeatureRules(props: GlyphFeatureRulesProps) {
  const { glyphId, state, onStateChange } = props
  const { t } = useTranslation()
  const [addedRuleIds, setAddedRuleIds] = useState<readonly string[]>([])
  const features = useMemo(() => {
    const rank = ({ rows }: GlyphFeature) =>
      rows.some(({ rule }) => addedRuleIds.includes(rule.id))
        ? 0
        : // Kerning alone can fill the panel.
          rows[0]!.lookup.table === 'GSUB'
          ? 1
          : 2
    return listGlyphFeatures(state, glyphId).sort(
      (left, right) => rank(left) - rank(right)
    )
  }, [addedRuleIds, glyphId, state])
  const tags = useMemo(() => listTagsForGlyph(state, glyphId), [glyphId, state])
  const unsearchableTags = useMemo(() => listUnsearchableTags(state), [state])
  const rememberAdded = (ruleId: string) =>
    setAddedRuleIds((current) => [ruleId, ...current])

  return (
    <Stack gap={4}>
      <Menu.Root
        onSelect={({ value }) => {
          const added = addGlyphToFeature(state, value, glyphId)
          if (added) {
            rememberAdded(added.ruleId)
            onStateChange(added.state)
          }
        }}
      >
        <Menu.Trigger asChild>
          <Button size="sm" variant="outline" alignSelf="flex-start">
            {t('editor.addToFeature')}
          </Button>
        </Menu.Trigger>
        <Portal>
          <Menu.Positioner>
            <Menu.Content maxH="320px" overflowY="auto">
              {tags.map((tag) => (
                <Menu.Item key={tag} value={tag}>
                  <Text as="span" flex={1}>
                    {getFeatureName(t, tag)}
                  </Text>
                  <Text
                    as="span"
                    fontSize="xs"
                    fontFamily="mono"
                    color="mutedForeground"
                  >
                    {tag}
                  </Text>
                </Menu.Item>
              ))}
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root>
      {features.map((glyphFeature) => (
        <FeatureSection
          key={glyphFeature.feature.id}
          {...props}
          addedRuleIds={addedRuleIds}
          glyphFeature={glyphFeature}
          onAdded={rememberAdded}
        />
      ))}
      {features.length === 0 && unsearchableTags.length === 0 ? (
        <Text fontSize="xs" color="mutedForeground">
          {t('editor.glyphInNoFeature')}
        </Text>
      ) : null}
      {unsearchableTags.length > 0 ? (
        <Text fontSize="xs" color="mutedForeground">
          {t('editor.featuresNotSearched', {
            tags: unsearchableTags.join('、'),
          })}
        </Text>
      ) : null}
    </Stack>
  )
}
