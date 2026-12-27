import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig({
  // Entry raw JS is ~719 KB (three.js dominates); scripts/size.mjs budgets entry gzip <= 200 KB and lists on-demand chunks.
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 700 },
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  // Cap unit workers: the geometry determinism/performance tests build full scenes, and spawning
  // one worker per file on a many-core machine causes CPU-contention timeouts.
  test: { include: ['tests/**/*.test.ts'], maxWorkers: 2, testTimeout: 15000 },
});
