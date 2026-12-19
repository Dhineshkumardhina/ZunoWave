import React from 'react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string;
  scopeLabel?: string;
  onReset?: () => void;
  onNavigateHome?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = { hasError: false };

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  public componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[ZunoWave ErrorBoundary]', error, info.componentStack);
  }

  public componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false });
    this.props.onReset?.();
  };

  private handleNavigateHome = (): void => {
    this.setState({ hasError: false });
    if (this.props.onNavigateHome) {
      this.props.onNavigateHome();
    } else {
      window.location.assign('/dashboard');
    }
  };

  public render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="min-h-[320px] flex items-center justify-center p-6"
      >
        <div className="w-full max-w-md rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant/70 p-6 text-center space-y-4 shadow-sm">
          <div className="mx-auto h-12 w-12 rounded-2xl bg-light-error-container text-light-on-error-container flex items-center justify-center">
            <span className="material-symbols-outlined text-[24px]">error_outline</span>
          </div>
          <div className="space-y-1.5">
            <h2 className="font-headline text-[19px] text-light-on-surface">
              Something went wrong{this.props.scopeLabel ? ` in ${this.props.scopeLabel}` : ''}
            </h2>
            <p className="text-[13px] text-light-on-surface-variant leading-relaxed">
              This view encountered an unexpected error. Your other workspace modules remain safe.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="px-4 py-2 rounded-lg bg-light-primary hover:bg-light-primary-container text-light-on-primary text-[13px] font-medium cursor-pointer"
            >
              Try Again
            </button>
            <button
              type="button"
              onClick={this.handleNavigateHome}
              className="px-4 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container-low text-light-on-surface text-[13px] font-medium cursor-pointer"
            >
              Return to Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }
}
