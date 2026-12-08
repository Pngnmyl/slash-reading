// 自動テストの設定
// 手元で動かすとき：npm ci → npx playwright install chromium（初回だけ）→ npm test
// 1つのファイルだけ：npx playwright test tests/reader.spec.ts　／　画面を見ながら：npx playwright test --ui
import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
const CI = !!process.env.CI;

export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  forbidOnly: CI,
  // GitHub Actions では、たまたまの失敗で公開が止まらないよう、失敗したテストを1回だけやり直す
  retries: CI ? 1 : 0,
  workers: CI ? 2 : undefined,
  reporter: CI ? [['list'], ['github']] : [['list']],
  use: {
    baseURL: `http://localhost:${PORT}/`,
    locale: 'ja-JP',
    // サービスワーカーは、オフラインのテスト（offline.spec.ts）だけで使う
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node tests/server.mjs',
    url: `http://localhost:${PORT}/index.html`,
    env: { PORT: String(PORT) },
    reuseExistingServer: !CI,
  },
});
