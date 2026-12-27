import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e',
  // One worker: the suite drives one shared, WebGL-heavy preview and the serial run is the
  // verified baseline (~4.5 min). With the default parallel workers, several tests timed out under CPU contention
  // on the reference machine before the worker cap. Do not add retries.
  workers: 1,
  fullyParallel: false,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    browserName: 'chromium',
  },
  webServer: {
    // --bypass-lock: Vite holds a per-project process lock, so a preview already running from
    // another terminal would otherwise stop this webServer from starting. Note that a preview
    // still bound to 127.0.0.1:4173 also blocks the run (--strictPort), so stop it first.
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort --bypass-lock',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 30000,
  },
});
