import {
  Badge,
  Box,
  Button,
  Heading,
  HStack,
  Input,
  Separator,
  Tag,
  Text,
  VStack,
} from '@chakra-ui/react'
import { NavArrowDown, NavArrowRight } from 'iconoir-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  groupByFeature,
  REGISTERED_FEATURE_TAGS,
  type FeatureGroup,
} from '@/lib/openTypeFeatures'
import { NativeSelect } from '@/components/ui/native-select'
import { getFeatureName } from '@/features/common/openTypeFeatures/utils/featureName'
import type { WorkspaceFeatureRow } from '@/features/featureWorkspace/workspaceFeatureModel'
import type { FeatureWorkspaceView } from '@/features/featureWorkspace/workspaceView'

interface FeatureNavProps {
  classCount: number
  projectTitle: string
  rows: WorkspaceFeatureRow[]
  selectedTag: string | null
  view: FeatureWorkspaceView
  onAddFeature: (tag: string) => void
  onBack: () => void
  onOpenRow: (row: WorkspaceFeatureRow) => void
  onViewChange: (view: FeatureWorkspaceView) => void
}

const CUSTOM_TAG = 'custom'
// Marks come from anchors, and scripts Kumiko has no tools for need a .fea file.
const NOT_OFFERED = new Set(
  'mark mkmk abvm blwm curs aalt rvrn stch ltra ltrm rtla rtlm ljmo vjmo tjmo nukt akhn rphf rkrf pref blwf abvf half pstf vatu cjct cfar pres abvs blws psts haln init medi med2 fina fin2 fin3 isol'.split(
    ' '
  )
)

const nextNumberedTag = (prefix: 'ss' | 'cv', used: ReadonlySet<string>) => {
  const last = prefix === 'ss' ? 20 : 99
  for (let number = 1; number <= last; number += 1) {
    const tag = `${prefix}${String(number).padStart(2, '0')}`
    if (!used.has(tag)) {
      return tag
    }
  }
  return null
}

function NavRow({
  isSelected,
  isDimmed = false,
  onClick,
  children,
}: {
  isSelected: boolean
  isDimmed?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Button
      w="100%"
      minW={0}
      pl={3}
      pr={2}
      gap={2}
      size="sm"
      justifyContent="flex-start"
      variant={isSelected ? 'solid' : 'ghost'}
      color={isSelected ? 'primaryForeground' : 'foreground'}
      fontWeight="900"
      opacity={isDimmed && !isSelected ? 0.6 : 1}
      aria-current={isSelected ? 'page' : undefined}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}

export function FeatureNav({
  classCount,
  projectTitle,
  rows,
  selectedTag,
  view,
  onAddFeature,
  onBack,
  onOpenRow,
  onViewChange,
}: FeatureNavProps) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [collapsedGroups, setCollapsedGroups] = useState<
    ReadonlySet<FeatureGroup>
  >(new Set())
  const [isAddingCustomTag, setIsAddingCustomTag] = useState(false)

  const trimmedQuery = query.trim().toLowerCase()
  const visibleRows = trimmedQuery
    ? rows.filter((row) =>
        `${row.tag} ${getFeatureName(t, row.tag)}`
          .toLowerCase()
          .includes(trimmedQuery)
      )
    : rows
  const groups = groupByFeature(visibleRows, (row) => row.tag)

  const addableGroups = useMemo(() => {
    const used = new Set(rows.map((row) => row.tag))
    const tags = [
      ...REGISTERED_FEATURE_TAGS.filter(
        (tag) => !used.has(tag) && !NOT_OFFERED.has(tag)
      ),
      ...(['ss', 'cv'] as const).flatMap(
        (prefix) => nextNumberedTag(prefix, used) ?? []
      ),
    ]
    return groupByFeature(tags, (tag) => tag)
  }, [rows])

  const toggleGroup = (group: FeatureGroup) =>
    setCollapsedGroups((current) => {
      const next = new Set(current)
      if (!next.delete(group)) {
        next.add(group)
      }
      return next
    })
  const commitCustomTag = (tag: string) => {
    setIsAddingCustomTag(false)
    if (tag.trim()) {
      onAddFeature(tag)
    }
  }

  return (
    <Box p={4} h="100%" display="flex" flexDirection="column" bg="background">
      <VStack align="stretch" gap={3} mb={4}>
        <HStack justify="space-between" align="flex-start">
          <Box minW={0}>
            <Heading
              color="foreground"
              fontSize="22px"
              lineHeight="1.1"
              whiteSpace="nowrap"
              letterSpacing="0"
            >
              {t('featureWorkspace.title')}
            </Heading>
            <Text fontSize="sm" color="mutedForeground" mt={2} lineClamp={2}>
              {projectTitle}
            </Text>
          </Box>
          <Button size="sm" variant="ghost" flexShrink={0} onClick={onBack}>
            ⬅︎ {t('featureWorkspace.backToOverview')}
          </Button>
        </HStack>
        <Input
          size="sm"
          type="search"
          value={query}
          placeholder={t('featureWorkspace.featureSearch')}
          aria-label={t('featureWorkspace.featureSearch')}
          onChange={(event) => setQuery(event.target.value)}
        />
      </VStack>
      <Separator mb={4} borderColor="haze" opacity={0.55} />
      <Box flex={1} minH={0} bg="card" borderRadius="sm" overflow="auto" p={2}>
        <VStack align="stretch" gap={1}>
          <NavRow
            isSelected={view.kind === 'home'}
            onClick={() => onViewChange({ kind: 'home' })}
          >
            {t('featureWorkspace.tryOut')}
          </NavRow>
          <NavRow
            isSelected={view.kind === 'index'}
            onClick={() => onViewChange({ kind: 'index' })}
          >
            <Text flex={1} textAlign="left">
              {t('featureWorkspace.allFeatures')}
            </Text>
            <Tag.Root size="sm">{rows.length}</Tag.Root>
          </NavRow>
          <NavRow
            isSelected={view.kind === 'classes'}
            onClick={() => onViewChange({ kind: 'classes' })}
          >
            <Text flex={1} textAlign="left">
              {t('featureWorkspace.openClasses')}
            </Text>
            <Tag.Root size="sm">{classCount}</Tag.Root>
          </NavRow>

          {groups.length === 0 && trimmedQuery ? (
            <Text fontSize="sm" color="mutedForeground" px={3} py={2}>
              {t('featureWorkspace.noFeatureMatches')}
            </Text>
          ) : null}
          {groups.map(({ group, items }) => {
            const isExpanded =
              trimmedQuery !== '' || !collapsedGroups.has(group)
            const Icon = isExpanded ? NavArrowDown : NavArrowRight
            return (
              <Box key={group}>
                <Button
                  w="100%"
                  size="sm"
                  variant="ghost"
                  justifyContent="flex-start"
                  gap={1.5}
                  pl={1}
                  fontWeight="900"
                  aria-expanded={isExpanded}
                  onClick={() => toggleGroup(group)}
                >
                  <Icon width={16} height={16} strokeWidth={2.25} aria-hidden />
                  {t(`featureNames.groups.${group}`)}
                </Button>
                {isExpanded
                  ? items.map((row) => (
                      <NavRow
                        key={row.tag}
                        isSelected={selectedTag === row.tag}
                        isDimmed={!row.enabled}
                        onClick={() => onOpenRow(row)}
                      >
                        <Text flex={1} minW={0} textAlign="left" lineClamp={1}>
                          {getFeatureName(t, row.tag)}
                        </Text>
                        <Text
                          fontFamily="mono"
                          fontSize="xs"
                          fontWeight="500"
                          opacity={0.7}
                        >
                          {row.tag}
                        </Text>
                        {row.diagnosticsCount > 0 ? (
                          <Badge size="sm" colorPalette="yellow">
                            {row.diagnosticsCount}
                          </Badge>
                        ) : row.enabled ? (
                          <Tag.Root size="sm">{row.ruleCount}</Tag.Root>
                        ) : (
                          <Tag.Root size="sm" variant="outline">
                            {t('featureWorkspace.notExported')}
                          </Tag.Root>
                        )}
                      </NavRow>
                    ))
                  : null}
              </Box>
            )
          })}
        </VStack>
      </Box>
      <Box pt={3}>
        {isAddingCustomTag ? (
          <Input
            size="sm"
            fontFamily="mono"
            autoFocus
            maxLength={4}
            placeholder={t('featureWorkspace.addFeatureTagPlaceholder')}
            aria-label={t('featureWorkspace.addFeature')}
            onBlur={(event) => commitCustomTag(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.currentTarget.blur()
              } else if (event.key === 'Escape') {
                setIsAddingCustomTag(false)
              }
            }}
          />
        ) : (
          <NativeSelect
            size="sm"
            fieldProps={{
              'aria-label': t('featureWorkspace.addFeatureStandard'),
              value: '',
              onChange: (event) => {
                if (event.target.value === CUSTOM_TAG) {
                  setIsAddingCustomTag(true)
                } else {
                  onAddFeature(event.target.value)
                }
              },
            }}
          >
            <option value="" disabled>
              ＋ {t('featureWorkspace.addFeatureStandard')}
            </option>
            {addableGroups.map(({ group, items }) => (
              <optgroup key={group} label={t(`featureNames.groups.${group}`)}>
                {items.map((tag) => (
                  <option key={tag} value={tag}>
                    {getFeatureName(t, tag)}（{tag}）
                  </option>
                ))}
              </optgroup>
            ))}
            <option value={CUSTOM_TAG}>
              {t('featureWorkspace.addFeatureCustom')}
            </option>
          </NativeSelect>
        )}
      </Box>
    </Box>
  )
}
