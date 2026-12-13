import { lazy, type ComponentType } from 'react';

declare const __BUILD_ID__: string;
export const BUILD_ID: string = typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : 'dev';

const KEY = 'erp-chunk-reload';

export function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return /ChunkLoadError|Loading chunk|dynamically imported module|Importing a module script failed|error loading dynamically imported module|Failed to fetch dynamically/i.test(
    msg
  );
}

/** Reload once per build after a stale-deployment chunk failure. Returns false if already tried. */
export function reloadOnceForNewDeployment(): boolean {
  try {
    const tried = sessionStorage.getItem(KEY);
    if (tried === BUILD_ID) return false;
    sessionStorage.setItem(KEY, BUILD_ID);
  } catch {
    /* storage blocked — fall through to a single reload attempt guarded by the URL flag */
    if (location.search.includes('reloaded=1')) return false;
  }
  // Make sure the next load cannot come from an old service-worker cache
  const go = () => {
    const u = new URL(location.href);
    u.searchParams.set('reloaded', '1');
    location.replace(u.toString());
  };
  if ('caches' in window) {
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .catch(() => undefined)
      .finally(go);
  } else go();
  return true;
}

/** Called once the app rendered successfully: clears the reload guard and the URL flag. */
export function markAppHealthy() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  if (location.search.includes('reloaded=1')) {
    const u = new URL(location.href);
    u.searchParams.delete('reloaded');
    history.replaceState(null, '', u.toString());
  }
}

/** React.lazy with one quick network retry, then a controlled reload for stale deployments. */
export function lazyWithRecovery<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      const mod = await factory();
      markAppHealthy();
      return mod;
    } catch (first) {
      if (!isChunkLoadError(first)) throw first;
      await new Promise((r) => setTimeout(r, 600));
      try {
        const mod = await factory();
        markAppHealthy();
        return mod;
      } catch (second) {
        if (reloadOnceForNewDeployment()) return new Promise<never>(() => undefined); // page is reloading
        throw second;
      }
    }
  });
}
