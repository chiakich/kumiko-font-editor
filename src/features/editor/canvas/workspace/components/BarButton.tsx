import { Button, type ButtonProps } from '@chakra-ui/react'

const LABEL = 'whiteAlpha.900'

// The outline variant is pale in light mode, and the bars are dark in both.
export function BarButton(props: ButtonProps) {
  return (
    <Button
      size="xs"
      h={{ base: 11, lg: 7 }}
      minW={{ base: 11, lg: 0 }}
      px={2}
      gap={1}
      variant="outline"
      bg="whiteAlpha.200"
      color={LABEL}
      _hover={{ bg: 'whiteAlpha.300', color: LABEL }}
      _active={{ bg: 'whiteAlpha.300', color: LABEL }}
      {...props}
    />
  )
}
