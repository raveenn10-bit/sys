import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { ErrorBoundary } from './components/ErrorBoundary';
import { isChunkLoadError, reloadOnceForNewDeployment } from './lib/chunk-recovery';

// Vite emits this when a preloaded chunk of an old deployment is missing
// (not prevented: the import still rejects, so lazyWithRecovery / ErrorBoundary see the real error)
window.addEventListener('vite:preloadError', () => {
  reloadOnceForNewDeployment();
});
window.addEventListener('unhandledrejection', (e) => {
  if (isChunkLoadError(e.reason)) reloadOnceForNewDeployment();
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        reg.update().catch(() => undefined);
        // re-check for a new deployment whenever the app comes back to the foreground
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') reg.update().catch(() => undefined);
        });
      })
      .catch((err) => console.warn('Service worker registration failed', err));
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary scope="app">
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
