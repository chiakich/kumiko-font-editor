'use client'

/* eslint-disable react-refresh/only-export-components */

import {
  Toaster as ChakraToaster,
  Portal,
  Spinner,
  Stack,
  Toast,
  createToaster,
} from '@chakra-ui/react'
import type { ComponentProps } from 'react'

export const toaster = createToaster({
  // The buttons that finish a dialog are at the other end.
  placement: 'bottom-start',
  pauseOnPageIdle: true,
})

type ToasterProps = Partial<
  Pick<ComponentProps<typeof ChakraToaster>, 'css' | 'toaster'>
>

export const Toaster = ({ toaster: source = toaster, css }: ToasterProps) => {
  return (
    <Portal>
      <ChakraToaster toaster={source} insetInline={{ mdDown: '4' }} css={css}>
        {(toast) => (
          <Toast.Root width={{ md: 'sm' }}>
            {toast.type === 'loading' ? (
              <Spinner size="sm" color="blue.solid" />
            ) : (
              <Toast.Indicator />
            )}
            <Stack gap="1" flex="1" maxWidth="100%">
              {toast.title && <Toast.Title>{toast.title}</Toast.Title>}
              {toast.description && (
                <Toast.Description>{toast.description}</Toast.Description>
              )}
            </Stack>
            {toast.action && (
              <Toast.ActionTrigger>{toast.action.label}</Toast.ActionTrigger>
            )}
            {toast.closable && <Toast.CloseTrigger />}
          </Toast.Root>
        )}
      </ChakraToaster>
    </Portal>
  )
}
