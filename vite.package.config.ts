import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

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
  }
});
