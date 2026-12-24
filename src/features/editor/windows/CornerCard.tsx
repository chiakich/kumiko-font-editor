import { HStack, type StackProps } from '@chakra-ui/react'
import { CAPSULE } from '@/features/common/capsule'

// The bars in the corners of the canvas.
export function CornerCard(props: StackProps) {
  return <HStack position="absolute" zIndex={10} {...CAPSULE} {...props} />
}
