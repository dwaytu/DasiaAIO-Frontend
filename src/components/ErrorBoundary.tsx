import { Component, ErrorInfo, ReactNode } from 'react'
import { logError } from '../utils/logger'

interface ErrorBoundaryProps {
  children: ReactNode
  sectionLabel: string
  onRetry?: () => void
  retryLabel?: string
  inline?: boolean
  renderRecovery?: (recovery: ReactNode) => ReactNode
}

interface ErrorBoundaryState {
  hasError: boolean
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props)
    this.state = { hasError: false }
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true }
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    logError(`[ErrorBoundary] ${this.props.sectionLabel}`, error)
    if (errorInfo.componentStack) {
      console.error(errorInfo.componentStack)
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false })

    if (this.props.onRetry) {
      this.props.onRetry()
    }
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children
    }

    const recovery = (
      <section className="w-full rounded border border-warning-border bg-surface p-4">
        <div role="alert">
          <h2 className="text-base font-bold text-text-primary">{this.props.sectionLabel} unavailable</h2>
          <p className="mt-2 text-sm text-text-secondary">This section could not load. Try again to recover it.</p>
        </div>
        <button type="button" onClick={this.handleRetry} className="soc-btn soc-btn-neutral mt-3 min-h-11 px-3">
          {this.props.retryLabel ?? `Retry ${this.props.sectionLabel.toLowerCase()}`}
        </button>
      </section>
    )
    if (this.props.renderRecovery) return this.props.renderRecovery(recovery)
    return this.props.inline ? recovery : (
      <main id="maincontent" className="mx-auto flex h-full max-w-lg items-center px-4" tabIndex={-1}>{recovery}</main>
    )
  }
}

export default ErrorBoundary
