import React from 'react';
import { RefreshCw, AlertTriangle } from 'lucide-react';
import { isChunkLoadError, reloadOnceForNewDeployment } from '../lib/chunk-recovery';

type Props = { children: React.ReactNode; scope?: string; onReset?: () => void };
type State = { error: Error | null };

export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error(`[ErrorBoundary${this.props.scope ? `:${this.props.scope}` : ''}]`, error, info.componentStack);
    if (isChunkLoadError(error)) reloadOnceForNewDeployment();
  }

  private retry = () => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  private hardReload = async () => {
    try {
      const regs = await navigator.serviceWorker?.getRegistrations?.();
      await Promise.all((regs || []).map((r) => r.update().catch(() => undefined)));
      const keys = await caches?.keys?.();
      await Promise.all((keys || []).map((k) => caches.delete(k)));
    } catch {
      /* ignore */
    }
    location.reload();
  };

  render() {
    if (!this.state.error) return this.props.children;
    const chunk = isChunkLoadError(this.state.error);
    return (
      <div role="alert" className="min-h-[50vh] grid place-items-center p-6">
        <div className="max-w-md w-full text-center rounded-2xl border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-900 p-6 shadow-xl">
          <div className="mx-auto w-12 h-12 rounded-full grid place-items-center bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h2 className="mt-4 text-lg font-bold">{chunk ? 'A new version is available' : 'This section could not be displayed'}</h2>
          <p className="mt-1 text-sm text-slate-500">
            {chunk
              ? 'The system was updated while this page was open. Reload to continue with the latest version — your data is safe.'
              : 'Something went wrong while opening this screen. Your data is safe. Try again, or reload the app.'}
          </p>
          <div className="mt-5 flex flex-col sm:flex-row gap-2 justify-center">
            {!chunk && (
              <button onClick={this.retry} className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-navy-600 text-sm font-semibold">
                Try again
              </button>
            )}
            <button
              onClick={this.hardReload}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gold-500 text-navy-950 text-sm font-bold"
            >
              <RefreshCw className="w-4 h-4" /> Reload app
            </button>
          </div>
        </div>
      </div>
    );
  }
}
