import { cpSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin'
};

function copyLicenses() {
  return {
    name: 'gin-copy-licenses',
    closeBundle() {
      cpSync('LICENSE', 'dist/LICENSE');
      cpSync('THIRD_PARTY_NOTICES.md', 'dist/THIRD_PARTY_NOTICES.md');
      cpSync('licenses', 'dist/licenses', { recursive: true });

      const licenseFiles = readdirSync('dist/licenses')
        .filter((file) => file !== 'index.html')
        .sort();
      const escapeHtml = (value: string) =>
        value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
      const items = licenseFiles.map((file) => `      <li><a href="./${encodeURIComponent(file)}">${escapeHtml(file)}</a></li>`).join('\n');
      writeFileSync(
        'dist/licenses/index.html',
        `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Gin licenses</title>
  </head>
  <body>
    <h1>Gin licenses</h1>
    <p>This software is based in part on the work of the Independent JPEG Group.</p>
    <ul>
      <li><a href="../LICENSE">Gin license (Apache-2.0)</a></li>
      <li><a href="../THIRD_PARTY_NOTICES.md">Third-party notices</a></li>
    </ul>
    <h2>Component license texts</h2>
    <ul>
${items}
    </ul>
  </body>
</html>
`
      );
    }
  };
}

function removeUnusedEngineGlue() {
  return {
    name: 'gin-remove-unused-engine-glue',
    closeBundle() {
      for (const file of readdirSync('dist/assets')) {
        if (/^vips-es6-.+\.js$/.test(file)) {
          rmSync(`dist/assets/${file}`);
        }
      }
    }
  };
}

export default defineConfig({
  base: './',
  server: {
    headers: isolationHeaders
  },
  preview: {
    headers: isolationHeaders
  },
  resolve: {
    alias: {
      'gin-engine': fileURLToPath(new URL('./engine/vips-es6.js', import.meta.url)),
      'gin-output-limit': fileURLToPath(new URL('./src/output-limit.ts', import.meta.url))
    }
  },
  optimizeDeps: {
    // Keep worker module imports prebundled in development for WebKit's COEP module-worker behavior.
    include: ['gin-engine', 'gin-output-limit']
  },
  worker: {
    format: 'es'
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        bench: fileURLToPath(new URL('./bench.html', import.meta.url))
      }
    }
  },
  plugins: [copyLicenses(), removeUnusedEngineGlue()],
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.mjs']
  }
});
