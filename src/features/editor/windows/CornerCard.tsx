import { HStack, type StackProps } from '@chakra-ui/react'

// The bars in the corners of the canvas.
export function CornerCard(props: StackProps) {
  return (
    <HStack
      position="absolute"
      zIndex={10}
      gap={0.5}
      h="46px"
      px={1}
      bg="card"
      color="foreground"
      border="1px solid"
      borderColor="controlBorder"
      borderRadius="lg"
      boxShadow="med"
      {...props}
    />
  )
}
