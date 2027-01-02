import { readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

function removeUnusedEngineGlue() {
  return {
    name: 'gin-package-remove-unused-engine-glue',
    closeBundle() {
      for (const file of readdirSync('dist/lib/assets')) {
        if (/^vips-es6-.+\.js$/.test(file)) {
          rmSync(`dist/lib/assets/${file}`);
        }
      }
    }
  };
}

export default defineConfig({
  base: './',
  resolve: {
    alias: {
      'gin-engine': fileURLToPath(new URL('./engine/vips-es6.js', import.meta.url)),
      'gin-output-limit': fileURLToPath(new URL('./src/output-limit.ts', import.meta.url))
    }
  },
  worker: {
    format: 'es'
  },
  build: {
    target: 'es2022',
    outDir: 'dist/lib',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        gin: fileURLToPath(new URL('./src/index.ts', import.meta.url))
      },
      preserveEntrySignatures: 'strict',
      output: {
        entryFileNames: 'gin.js'
      }
    }
  },
  plugins: [removeUnusedEngineGlue()]
});
