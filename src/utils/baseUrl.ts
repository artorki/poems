/**
 * Resolve the application base URL using Vite's `import.meta.env.BASE_URL`
 * so static corpus, search index, and metadata fetches work on both `/` and `/poems/`.
 */
export function getNormalizedBasePath(): string {
  const rawBase =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.BASE_URL === 'string'
      ? import.meta.env.BASE_URL
      : './';
  return rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
}

/**
 * Resolve an absolute base URL suitable for passing into module Web Workers
 * (where relative `fetch('./data/...')` would otherwise resolve against `/assets/`).
 */
export function resolveAppBaseUrl(): string {
  const normalizedBase = getNormalizedBasePath();
  if (typeof document !== 'undefined' && document.baseURI) {
    return new URL(normalizedBase, document.baseURI).toString();
  }
  if (typeof self !== 'undefined' && self.location) {
    if (normalizedBase.startsWith('/')) {
      return new URL(normalizedBase, self.location.origin).toString();
    }
    return new URL(normalizedBase, self.location.href).toString();
  }
  return normalizedBase;
}

/** Build a URL under `<BASE_URL>data/...` cleanly without double slashes. */
export function buildDataUrl(relativePath: string, baseUrl?: string): string {
  const clean = relativePath.replace(/^\/+/, '');
  if (baseUrl) {
    return new URL(`data/${clean}`, baseUrl).toString();
  }
  return `${getNormalizedBasePath()}data/${clean}`;
}
