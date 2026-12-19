import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const WEB_ROOT = fileURLToPath(new URL('./src/testxify/web', import.meta.url));
const OUT_DIR = fileURLToPath(new URL('./dist/testxify/', import.meta.url));

/**
 * Two build modes:
 * - default: browser UI served by `testx testxify` (data source `api.ts`)
 * - `cdn`: self-mounting bundle for a repository's own `index.html`
 *   (data source `embed.ts`, fixed `testxify.js` / `testxify.css` file names)
 */
export default defineConfig(({ mode }) => {
  const isCdn = mode === 'cdn';

  return {
    root: WEB_ROOT,
    base: isCdn ? './' : '/',
    plugins: [react()],
    resolve: {
      alias: {
        '@testxify/source': fileURLToPath(
          new URL(isCdn ? './src/testxify/web/source/embed.ts' : './src/testxify/web/source/api.ts', import.meta.url),
        ),
      },
    },
    // Library builds keep `process.env.NODE_ENV` as-is; the browser bundle must
    // ship the production React build instead of referencing an undefined `process`.
    define: isCdn ? { 'process.env.NODE_ENV': JSON.stringify('production') } : {},
    build: isCdn
      ? {
          outDir: `${OUT_DIR}cdn`,
          emptyOutDir: true,
          lib: {
            entry: fileURLToPath(new URL('./src/testxify/web/embed.tsx', import.meta.url)),
            name: 'Testxify',
            formats: ['iife'],
            fileName: () => 'testxify.js',
            cssFileName: 'testxify',
          },
        }
      : {
          outDir: `${OUT_DIR}web`,
          emptyOutDir: true,
        },
  };
});
