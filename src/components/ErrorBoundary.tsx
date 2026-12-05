import React from 'react';
import { RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error): void {
    console.error('Application ErrorBoundary caught:', error);
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      let friendly = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message) as { error?: string; path?: string };
        if (parsed.error) {
          friendly = `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
        }
      } catch {
        // Use raw message
      }

      return (
        <div className="min-h-dvh flex items-center justify-center bg-gradient-to-br from-white via-sky-50 to-pink-50 dark:bg-none dark:bg-[#120D10] p-6">
          <div className="w-full max-w-md rounded-2xl border border-sky-100 dark:border-stone-800 bg-white dark:bg-[#1B1418] p-6 text-center space-y-4">
            <h1 className="text-lg font-semibold text-slate-900 dark:text-stone-50">
              Something went wrong
            </h1>
            <p className="text-sm text-slate-600 dark:text-stone-400 break-words">
              {friendly}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-pink-600 hover:bg-pink-700 px-4 py-2.5 text-sm font-medium text-white transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-4 w-4" />
              Reload app
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
