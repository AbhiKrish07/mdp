import { defineConfig } from '@playwright/test';

const env = { SIM_API_PORT: '8719', SIM_API_URL: 'http://127.0.0.1:8719', SIM_DB_PATH: 'data/e2e.sqlite3', ALLOWED_ORIGINS: 'http://localhost:5390,http://localhost:5391', OLLAMA_URL: 'http://127.0.0.1:9' };

export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  timeout: 60_000,
  // Uses the locally installed Google Chrome, so no browser download is needed.
  use: { channel: 'chrome', permissions: ['microphone'], viewport: { width: 1440, height: 900 }, launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--enable-unsafe-swiftshader'] } },
  webServer: [
    { command: 'rm -f data/e2e.sqlite3 && .venv/bin/python services/simulator-api/run.py', url: 'http://127.0.0.1:8719/api/health', env },
    { command: 'npm run dev -w @desk/engineering-dashboard -- --port 5390', url: 'http://localhost:5390', env },
    { command: 'npm run dev -w @desk/user-companion -- --port 5391', url: 'http://localhost:5391', env },
  ],
});
