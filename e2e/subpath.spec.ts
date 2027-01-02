import { readdir, readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';

const PREFIX = '/demo-subpath/';

const contentTypes: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm'
};

async function serveDistAtSubpath(
  extraHeaders: Record<string, string> = {},
  options: { failFirstWasm?: boolean } = {}
): Promise<{ server: Server; url: string; control: { failWasm: boolean } }> {
  const dist = path.resolve('dist');
  const control = { failWasm: options.failFirstWasm === true };
  const server = createServer((request, response) => {
    void (async () => {
      const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (!requestUrl.pathname.startsWith(PREFIX)) {
        response.writeHead(404).end('not found');
        return;
      }

      let relativePath = decodeURIComponent(requestUrl.pathname.slice(PREFIX.length));
      if (relativePath === '' || relativePath.endsWith('/')) {
        relativePath += 'index.html';
      }
      const filePath = path.resolve(dist, relativePath);
      if (!filePath.startsWith(`${dist}${path.sep}`)) {
        response.writeHead(403).end('forbidden');
        return;
      }

      try {
        if (control.failWasm && filePath.endsWith('.wasm')) {
          response.writeHead(500, { 'Cache-Control': 'no-store' }).end('test-induced wasm failure');
          return;
        }
        const data = await readFile(filePath);
        response.writeHead(200, {
          'Content-Type': contentTypes[path.extname(filePath)] ?? 'application/octet-stream',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          'Cross-Origin-Resource-Policy': 'same-origin',
          ...extraHeaders
        });
        response.end(data);
      } catch {
        response.writeHead(404).end('not found');
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = (server.address() as AddressInfo).port;
  return { server, url: `http://127.0.0.1:${port}${PREFIX}`, control };
}

async function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

async function processReferenceImage(page: Page): Promise<void> {
  await page.locator('#file').setInputFiles(path.resolve('e2e/fixtures/exif6-1200x800.jpg'));
  await page.locator('#width').fill('900');
  await page.locator('#height').fill('900');
  await page.locator('#format').selectOption('jpeg');
  await page.locator('#process').click();

  await expect(page.locator('#status')).toContainText('Result: jpeg, 600 × 900', { timeout: 30_000 });
  await expect(page.locator('#download')).toBeVisible();
}

test('licenses are included and linked under a subpath', async ({ page }) => {
  const { server, url } = await serveDistAtSubpath();

  try {
    await page.goto(url);
    const link = page.getByRole('link', { name: 'Licenses' });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', './licenses/');

    const licensesUrl = new URL('./licenses/', url).toString();
    const indexResponse = await page.request.get(licensesUrl);
    expect(indexResponse.status()).toBe(200);
    const indexText = await indexResponse.text();
    expect(indexText).toContain('Gin licenses');
    expect(indexText).toContain('Third-party notices');

    for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'licenses/Apache-2.0.txt', 'licenses/wasm-vips-MIT.txt']) {
      const response = await page.request.get(new URL(file, url).toString());
      expect(response.status(), file).toBe(200);
      expect((await response.text()).length, file).toBeGreaterThan(100);
    }
  } finally {
    await closeServer(server);
  }
});

test('build served from a subpath processes a real image', async ({ page }) => {
  const { server, url } = await serveDistAtSubpath();
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));

  try {
    const response = await page.goto(url);
    expect(response).not.toBeNull();
    expect(response?.headers()['cross-origin-opener-policy']).toBe('same-origin');
    expect(response?.headers()['cross-origin-embedder-policy']).toBe('require-corp');

    await processReferenceImage(page);

    const paths = requests.map((request) => new URL(request).pathname);
    expect(paths.some((requestPath) => requestPath.startsWith('/assets/'))).toBe(false);
    expect(paths.some((requestPath) => requestPath.startsWith(`${PREFIX}assets/`))).toBe(true);
    expect(paths.some((requestPath) => requestPath.startsWith(`${PREFIX}assets/`) && requestPath.endsWith('.wasm'))).toBe(true);
    const demoAssets = await readdir('dist/assets');
    expect(demoAssets.some((file) => /^vips-es6-.+\.js$/.test(file))).toBe(true);
  } finally {
    await closeServer(server);
  }
});

test('build under strict CSP with wasm-unsafe-eval and without unsafe-eval processes a real image', async ({ page }) => {
  const csp = [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self'",
    "connect-src 'self'",
    "img-src 'self' blob:",
    "style-src 'self'",
    "object-src 'none'",
    "base-uri 'none'"
  ].join('; ');
  const { server, url } = await serveDistAtSubpath({ 'Content-Security-Policy': csp });

  try {
    const response = await page.goto(url);
    expect(response).not.toBeNull();
    await processReferenceImage(page);
  } finally {
    await closeServer(server);
  }
});

test('an initial wasm load failure shows a clear error and allows retry', async ({ page }) => {
  const { server, url, control } = await serveDistAtSubpath({}, { failFirstWasm: true });

  try {
    await page.goto(url);
    await page.locator('#file').setInputFiles(path.resolve('e2e/fixtures/exif6-1200x800.jpg'));
    await page.locator('#width').fill('900');
    await page.locator('#height').fill('900');
    await page.locator('#format').selectOption('jpeg');
    await page.locator('#process').click();

    await expect(page.locator('#status')).toContainText('The wasm-vips engine could not be initialized', { timeout: 30_000 });
    await expect(page.locator('#process')).toBeEnabled();

    control.failWasm = false;
    await page.locator('#process').click();
    await expect(page.locator('#status')).toContainText('Result: jpeg, 600 × 900', { timeout: 30_000 });
  } finally {
    await closeServer(server);
  }
});

test('without wasm-unsafe-eval the CSP error explains the exact requirement', async ({ page }) => {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "worker-src 'self'",
    "connect-src 'self'",
    "img-src 'self' blob:",
    "style-src 'self'",
    "object-src 'none'",
    "base-uri 'none'"
  ].join('; ');
  const { server, url } = await serveDistAtSubpath({ 'Content-Security-Policy': csp });

  try {
    await page.goto(url);
    await page.locator('#file').setInputFiles(path.resolve('e2e/fixtures/exif6-1200x800.jpg'));
    await page.locator('#process').click();

    await expect(page.locator('#status')).toContainText("Gin requires script-src to allow 'wasm-unsafe-eval'", { timeout: 30_000 });
    await expect(page.locator('#status')).toContainText("'unsafe-eval' is not needed for JavaScript");
  } finally {
    await closeServer(server);
  }
});
