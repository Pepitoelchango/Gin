export const compressionConfig = Object.freeze({
  gzip: Object.freeze({ level: 9 }),
  brotli: Object.freeze({ quality: 11 }),
  imageDecision:
    'JPEG, PNG and WebP fixtures are already-coded benchmark inputs rather than runtime library assets, so the audit server serves them with identity encoding.'
});

const compressibleExtensions = new Set(['.css', '.html', '.js', '.json', '.md', '.svg', '.txt', '.wasm']);

export function extensionOfPathname(pathname) {
  const basename = pathname.split('/').pop() ?? '';
  const dot = basename.lastIndexOf('.');
  return dot === -1 ? '' : basename.slice(dot);
}

export function isCompressibleExtension(extension) {
  return compressibleExtensions.has(extension);
}

function encodingQuality(acceptEncoding, encoding) {
  for (const token of acceptEncoding.toLowerCase().split(',')) {
    const parts = token.split(';').map((part) => part.trim());
    if (parts[0] !== encoding) {
      continue;
    }
    const qParameter = parts.slice(1).find((part) => part.startsWith('q='));
    if (qParameter === undefined) {
      return 1;
    }
    const q = Number(qParameter.slice(2));
    return Number.isFinite(q) ? q : 0;
  }
  return 0;
}

export function negotiateEncoding(acceptEncoding, extension) {
  if (!isCompressibleExtension(extension)) {
    return 'identity';
  }
  if (encodingQuality(acceptEncoding, 'br') > 0) {
    return 'br';
  }
  if (encodingQuality(acceptEncoding, 'gzip') > 0) {
    return 'gzip';
  }
  return 'identity';
}

export function isHashAssetPath(pathname) {
  const basename = pathname.split('/').pop() ?? '';
  return /^[A-Za-z0-9]+-[A-Za-z0-9_-]{8}\.(?:css|js|wasm)$/.test(basename);
}

export function cacheControlForPath(pathname, cacheProfile) {
  if (cacheProfile === 'no-store') {
    return 'no-store';
  }
  if (cacheProfile === 'cacheable' && isHashAssetPath(pathname)) {
    return 'public, max-age=31536000, immutable';
  }
  return 'no-cache';
}

export function categoryForPath(pathname) {
  if (pathname.startsWith('/benchmark-fixtures/')) {
    return 'fixture';
  }
  const basename = pathname.split('/').pop() ?? '';
  const extension = extensionOfPathname(pathname);
  if (extension === '.wasm') {
    return 'wasm';
  }
  if (basename.startsWith('worker-') && extension === '.js') {
    return 'worker';
  }
  if (extension === '.html') {
    return 'document';
  }
  if (extension === '.js') {
    return 'entry-js';
  }
  if (extension === '.css') {
    return 'css';
  }
  return 'other';
}
