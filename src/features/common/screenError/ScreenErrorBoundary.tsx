import { Component, type ReactNode } from 'react'
import { ScreenErrorMessage } from '@/features/common/screenError/ScreenErrorMessage'

interface ScreenErrorBoundaryState {
  error: unknown
  hasError: boolean
}

interface ScreenErrorBoundaryProps {
  children: ReactNode
  // The next screen gets a fresh start.
  screen: string
}

export class ScreenErrorBoundary extends Component<
  ScreenErrorBoundaryProps,
  ScreenErrorBoundaryState
> {
  state: ScreenErrorBoundaryState = { error: null, hasError: false }

  static getDerivedStateFromError(error: unknown): ScreenErrorBoundaryState {
    return { error, hasError: true }
  }

  componentDidUpdate(previous: ScreenErrorBoundaryProps) {
    if (this.state.hasError && previous.screen !== this.props.screen) {
      this.setState({ error: null, hasError: false })
    }
  }

  render() {
    return this.state.hasError ? (
      <ScreenErrorMessage error={this.state.error} />
    ) : (
      this.props.children
    )
  }
}
