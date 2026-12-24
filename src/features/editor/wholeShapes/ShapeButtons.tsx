import { Text } from '@chakra-ui/react'
import { Copy, Trash } from 'iconoir-react'
import { memo, type ComponentType } from 'react'
import { useTranslation } from 'react-i18next'
import { BarButton } from '@/features/editor/canvas/workspace/components/BarButton'
import { removeActivePoint } from '@/features/editor/strokes/strokeKeys'
import { duplicateSelection } from '@/features/editor/wholeShapes/shapeCommands'
import { useStore } from '@/store'
import { takeTouched } from '@/features/editor/wholeShapes/touchedMarquee'

function ShapeButton({
  icon: Icon,
  label,
  hint,
  onClick,
}: {
  icon?: ComponentType<{ width: number; height: number }>
  label: string
  hint: string
  onClick: () => void
}) {
  return (
    <BarButton title={hint} aria-label={label} onClick={onClick}>
      {Icon ? <Icon width={16} height={16} aria-hidden="true" /> : null}
      <Text
        as="span"
        display={{ base: Icon ? 'none' : 'inline', xl: 'inline' }}
      >
        {label}
      </Text>
    </BarButton>
  )
}

export const DuplicateButton = memo(function DuplicateButton({
  glyphId,
}: {
  glyphId: string
}) {
  const { t } = useTranslation()
  return (
    <ShapeButton
      icon={Copy}
      label={t('editor.shapes.duplicate')}
      hint={t('editor.shapes.duplicateHint')}
      onClick={() => duplicateSelection(glyphId)}
    />
  )
})

export function TakeTouchedButton() {
  const { t } = useTranslation()
  return (
    <ShapeButton
      label={t('editor.shapes.takeTouched')}
      hint={t('editor.shapes.takeTouchedHint')}
      onClick={takeTouched}
    />
  )
}

export const DeleteButton = memo(function DeleteButton({
  glyphId,
}: {
  glyphId: string
}) {
  const { t } = useTranslation()
  return (
    <ShapeButton
      icon={Trash}
      label={t('editor.shapes.delete')}
      hint={t('editor.shapes.deleteHint')}
      onClick={() => {
        if (removeActivePoint(glyphId)) return
        const state = useStore.getState()
        state.deleteSelectedNodesKeepingShape(glyphId, state.selectedNodeIds)
      }}
    />
  )
})
