import { Component, type ReactNode } from 'react'
import { ScreenErrorMessage } from '@/features/common/screenError/ScreenErrorMessage'

interface ScreenErrorBoundaryState {
  error: unknown
  hasError: boolean
}

export class ScreenErrorBoundary extends Component<
  { children: ReactNode },
  ScreenErrorBoundaryState
> {
  state: ScreenErrorBoundaryState = { error: null, hasError: false }

  static getDerivedStateFromError(error: unknown): ScreenErrorBoundaryState {
    return { error, hasError: true }
  }

  render() {
    return this.state.hasError ? (
      <ScreenErrorMessage error={this.state.error} />
    ) : (
      this.props.children
    )
  }
}
