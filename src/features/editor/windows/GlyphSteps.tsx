import { Button, Center, HStack, Menu, Portal, Text } from '@chakra-ui/react'
import { NavArrowDown, NavArrowLeft, NavArrowRight } from 'iconoir-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { getCharacterFont } from '@/design/typography'
import type { GlyphData } from '@/domain'
import {
  goThrough,
  openGlyph,
  useAdjacentGlyphs,
  useEditedGlyphId,
  useTodoCount,
} from '@/features/editor/windows/useAdjacentGlyphs'
import {
  getGlyphDisplayCharacter,
  TODO_NODE_ID,
} from '@/lib/glyph/glyphOverview'
import { useStore } from '@/store'

const nameOf = (glyph: GlyphData | null | undefined) =>
  glyph ? getGlyphDisplayCharacter(glyph) || glyph.name : ''

function Step({
  glyph,
  direction,
  isCompact,
}: {
  glyph: GlyphData | null
  direction: 'previous' | 'next'
  isCompact: boolean
}) {
  const { t } = useTranslation()
  const name = nameOf(glyph)
  const label = t(`editor.${direction}Glyph`)
  const Icon = direction === 'previous' ? NavArrowLeft : NavArrowRight
  return (
    <Button
      variant="ghost"
      size="sm"
      h={isCompact ? 11 : 8}
      minW={isCompact ? 11 : 8}
      px={1}
      gap={0}
      flexDirection={direction === 'previous' ? 'row' : 'row-reverse'}
      color="mutedForeground"
      fontWeight={500}
      fontFamily={getCharacterFont(name)}
      aria-label={name ? `${label} ${name}` : label}
      title={name ? `${label} ${name}` : label}
      disabled={!glyph}
      onClick={() => glyph && openGlyph(glyph)}
    >
      <Icon width={18} height={18} aria-hidden="true" />
      {isCompact ? null : (
        <Center as="span" maxW="60px" display="block" truncate>
          {name}
        </Center>
      )}
    </Button>
  )
}

const ALL_NODE_ID = 'all'

// What the arrows go through.
function StepsMenu({
  todoCount,
  isCompact,
  children,
}: {
  todoCount: number
  isCompact: boolean
  children: ReactNode
}) {
  const { t } = useTranslation()
  const sectionId = useStore((state) => state.overviewSectionId)
  const isTodo = sectionId === TODO_NODE_ID
  const lists = [
    {
      value: ALL_NODE_ID,
      label: t(
        isTodo || sectionId === ALL_NODE_ID
          ? 'fontOverview.allGlyphs'
          : 'editor.steps.sameList'
      ),
      count: null,
    },
    {
      value: TODO_NODE_ID,
      label: t('fontOverview.filterLabels.unfinished'),
      count: todoCount,
    },
  ]
  return (
    <Menu.Root positioning={{ placement: 'bottom' }}>
      <Menu.Trigger asChild>
        <Button
          variant="ghost"
          size="sm"
          h={isCompact ? 11 : 8}
          minW={isCompact ? 11 : 8}
          px={0.5}
          gap={0}
          title={t('editor.steps.goThrough')}
        >
          {children}
          <NavArrowDown width={12} height={12} aria-hidden="true" />
        </Button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="200px">
            <Menu.RadioItemGroup
              value={isTodo ? TODO_NODE_ID : ALL_NODE_ID}
              onValueChange={({ value }) => {
                if (isTodo || value === TODO_NODE_ID) goThrough(value)
              }}
            >
              <Menu.ItemGroupLabel>
                {t('editor.steps.goThrough')}
              </Menu.ItemGroupLabel>
              {lists.map(({ value, label, count }) => (
                <Menu.RadioItem
                  key={value}
                  value={value}
                  minH={isCompact ? 11 : 9}
                >
                  <Menu.ItemIndicator />
                  <Text flex="1">{label}</Text>
                  {count === null ? null : (
                    <Text color="mutedForeground">
                      {count > 0
                        ? count.toLocaleString()
                        : t('editor.steps.allDone')}
                    </Text>
                  )}
                </Menu.RadioItem>
              ))}
            </Menu.RadioItemGroup>
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  )
}

export function GlyphSteps({ isCompact = false }: { isCompact?: boolean }) {
  const { t } = useTranslation()
  const glyphId = useEditedGlyphId()
  const name = useStore((state) =>
    nameOf(glyphId ? state.fontData?.glyphs[glyphId] : null)
  )
  const { previous, next } = useAdjacentGlyphs(glyphId)
  const todoCount = useTodoCount(glyphId)
  const isTodo = useStore(
    ({ overviewSectionId }) => overviewSectionId === TODO_NODE_ID
  )
  const isAllDone = todoCount === 0 && isTodo
  const title = (
    <Center
      as="span"
      display="block"
      px={1}
      minW={0}
      maxW={isCompact ? '72px' : '110px'}
      truncate
      textAlign="center"
      fontWeight={800}
      fontSize={Array.from(name).length > 1 ? 'xs' : 'lg'}
      lineHeight={1.3}
      fontFamily={getCharacterFont(name)}
      title={name}
      aria-current="true"
    >
      {name}
    </Center>
  )
  return (
    <HStack gap={0} minW={0}>
      <Step glyph={previous} direction="previous" isCompact={isCompact} />
      {todoCount !== null && (todoCount > 0 || isTodo) ? (
        <StepsMenu todoCount={todoCount} isCompact={isCompact}>
          {title}
          {isAllDone ? (
            <Text as="span" fontSize="xs" color="mutedForeground">
              {t('editor.steps.allDone')}
            </Text>
          ) : null}
        </StepsMenu>
      ) : (
        title
      )}
      <Step glyph={next} direction="next" isCompact={isCompact} />
    </HStack>
  )
}
